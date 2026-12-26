import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Between, DataSource, type EntityManager, In, IsNull } from 'typeorm';
import { EstateEmployee } from '../users/estate-employee.entity';
import { DailyPluckingRecordEntity } from './daily-plucking-record.entity';
import type {
  AddPluckingRecordDto,
  AddWorkerDto,
  EditPluckingRecordDto,
  RecordRangeQuery,
  UpdateWorkerDto,
} from './dto/plucking.dto';
import {
  type EstateAccess,
  type EstateActor,
  PluckingAccessService,
} from './plucking-access.service';
import { PluckingCompletionReportEntity } from './plucking-completion-report.entity';
import {
  EDIT_WINDOW_DAYS,
  MAX_RANGE_DAYS,
  addDays,
  colomboToday,
  isRealDate,
} from './plucking-dates';
import { PluckingEmployeeEntity } from './plucking-employee.entity';
import { PluckingRecordRevisionEntity } from './plucking-record-revision.entity';

export interface PublicWorker {
  id: number;
  name: string;
  contactNumber: string | null;
  isActive: boolean;
}

export interface PublicPluckingRecord {
  id: number;
  workerId: number;
  workerName: string;
  date: string;
  weightKg: number;
  notes: string | null;
  recordedAt: string;
  recordedBy: { name: string; role: 'owner' | 'manager' };
  editable: boolean;
  reportId: number | null;
}

export interface PublicRevision {
  action: 'create' | 'edit' | 'delete';
  oldWeightKg: number | null;
  newWeightKg: number | null;
  reason: string | null;
  changedBy: { name: string; role: 'owner' | 'manager' };
  changedAt: string;
}

const kg = (v: string | null) => (v === null ? null : Number(v));
const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Takes the estate day's lock for the rest of the transaction: a record change and a report
 * submit, return or resubmit for the same estate and day never interleave.
 */
export async function lockDay(
  m: EntityManager,
  estateId: number,
  date: string,
): Promise<void> {
  await m.query('SELECT pg_advisory_xact_lock($1, hashtext($2))', [
    estateId,
    `plucking:${date}`,
  ]);
}

/**
 * Whether a day's records can change: a returned report reopens its day at any age; a submitted
 * or reviewed one locks it; with no report, the last 7 days up to today are open.
 */
export function dayIsOpen(
  report: Pick<PluckingCompletionReportEntity, 'status'> | null,
  date: string,
  today: string,
): boolean {
  if (report) return report.status === 'returned';
  return date <= today && date >= addDays(today, -EDIT_WINDOW_DAYS);
}

/** #219: an estate's pluckers and their daily weighings. */
@Injectable()
export class PluckingRecordsService {
  constructor(
    private readonly db: DataSource,
    private readonly access: PluckingAccessService,
  ) {}

  /* ── workers ─────────────────────────────────────────────── */

  async listWorkers(
    actor: EstateActor,
    estateId: number,
  ): Promise<PublicWorker[]> {
    await this.access.forEstate(actor, estateId);
    const workers = await this.workersOf(estateId);
    return workers.sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
  }

  async addWorker(
    actor: EstateActor,
    estateId: number,
    dto: AddWorkerDto,
  ): Promise<PublicWorker> {
    await this.access.forEstate(actor, estateId);
    return this.db.transaction(async (m) => {
      const employee = await m.getRepository(EstateEmployee).save(
        m.getRepository(EstateEmployee).create({
          user_id: null,
          estate_id: estateId,
          name: dto.name.trim(),
          date_of_birth: null,
          nic: null,
          contact_number: dto.contactNumber?.trim() || null,
          role: 'plucking_employee',
          is_active: true,
        }),
      );
      const plucker = await m.getRepository(PluckingEmployeeEntity).save(
        m.getRepository(PluckingEmployeeEntity).create({
          employeeId: employee.id,
        }),
      );
      return {
        id: plucker.id,
        name: employee.name,
        contactNumber: employee.contact_number,
        isActive: true,
      };
    });
  }

  async updateWorker(
    actor: EstateActor,
    estateId: number,
    workerId: number,
    dto: UpdateWorkerDto,
  ): Promise<PublicWorker> {
    await this.access.forEstate(actor, estateId);
    const { plucker, employee } = await this.findWorker(estateId, workerId);
    if (dto.name !== undefined) employee.name = dto.name.trim();
    if (dto.contactNumber !== undefined) {
      employee.contact_number = dto.contactNumber?.trim() || null;
    }
    if (dto.isActive !== undefined) employee.is_active = dto.isActive;
    await this.db.getRepository(EstateEmployee).save(employee);
    return {
      id: plucker.id,
      name: employee.name,
      contactNumber: employee.contact_number,
      isActive: employee.is_active !== false,
    };
  }

  /* ── records ─────────────────────────────────────────────── */

  async listRecords(
    actor: EstateActor,
    estateId: number,
    query: RecordRangeQuery,
    now = new Date(),
  ): Promise<{ records: PublicPluckingRecord[]; totalKg: number }> {
    await this.access.forEstate(actor, estateId);
    const today = colomboToday(now);
    const to = query.to ?? today;
    const from = query.from ?? `${to.slice(0, 8)}01`;
    if (!isRealDate(from) || !isRealDate(to) || from > to) {
      throw new BadRequestException('Give a valid date range (from ≤ to).');
    }
    if (addDays(from, MAX_RANGE_DAYS) < to) {
      throw new BadRequestException(
        `A range can cover at most ${MAX_RANGE_DAYS} days.`,
      );
    }
    const rows = await this.db.getRepository(DailyPluckingRecordEntity).find({
      where: { estateId, date: Between(from, to), deletedAt: IsNull() },
      order: { date: 'DESC', id: 'DESC' },
    });
    const records = await this.toPublic(estateId, rows, today);
    return {
      records,
      totalKg: round2(records.reduce((s, r) => s + r.weightKg, 0)),
    };
  }

  async addRecord(
    actor: EstateActor,
    estateId: number,
    dto: AddPluckingRecordDto,
    now = new Date(),
  ): Promise<PublicPluckingRecord> {
    const access = await this.access.forEstate(actor, estateId);
    const today = colomboToday(now);
    const date = dto.date ?? today;
    if (!isRealDate(date)) throw new BadRequestException('Give a real date.');
    if (date > today) {
      throw new BadRequestException("A record can't be for a future day.");
    }
    const { plucker, employee } = await this.findWorker(estateId, dto.workerId);
    if (employee.is_active === false) {
      throw new ConflictException('This worker is inactive.');
    }
    const saved = await this.db.transaction(async (m) => {
      await lockDay(m, estateId, date);
      const report = await this.dayReport(m, estateId, date);
      this.assertOpen(report, date, today);
      const record = await m.getRepository(DailyPluckingRecordEntity).save(
        m.getRepository(DailyPluckingRecordEntity).create({
          employeeId: plucker.id,
          managerId: access.managerId,
          estateId,
          date,
          weightKg: dto.weightKg.toFixed(2),
          notes: dto.notes?.trim() || null,
          recordedByUserId: access.userId,
          recordedAt: now,
          updatedAt: null,
          deletedAt: null,
          // a record added to a returned day goes back with the report
          completionReportId: report?.id ?? null,
        }),
      );
      await this.revise(
        m,
        access,
        record.id,
        'create',
        null,
        record.weightKg,
        null,
        now,
      );
      return record;
    });
    return (await this.toPublic(estateId, [saved], today))[0];
  }

  async editRecord(
    actor: EstateActor,
    estateId: number,
    recordId: number,
    dto: EditPluckingRecordDto,
    now = new Date(),
  ): Promise<PublicPluckingRecord> {
    const access = await this.access.forEstate(actor, estateId);
    if (dto.weightKg === undefined && dto.notes === undefined) {
      throw new BadRequestException('Change the weight or the notes.');
    }
    const today = colomboToday(now);
    const saved = await this.db.transaction(async (m) => {
      const record = await this.lockedRecord(m, estateId, recordId);
      this.assertOpen(
        await this.dayReport(m, estateId, record.date),
        record.date,
        today,
      );
      const old = record.weightKg;
      if (dto.weightKg !== undefined) record.weightKg = dto.weightKg.toFixed(2);
      if (dto.notes !== undefined) record.notes = dto.notes?.trim() || null;
      record.updatedAt = now;
      await m.getRepository(DailyPluckingRecordEntity).save(record);
      await this.revise(
        m,
        access,
        record.id,
        'edit',
        old,
        record.weightKg,
        dto.reason.trim(),
        now,
      );
      return record;
    });
    return (await this.toPublic(estateId, [saved], today))[0];
  }

  async deleteRecord(
    actor: EstateActor,
    estateId: number,
    recordId: number,
    reason: string,
    now = new Date(),
  ): Promise<{ ok: true }> {
    const access = await this.access.forEstate(actor, estateId);
    const today = colomboToday(now);
    await this.db.transaction(async (m) => {
      const record = await this.lockedRecord(m, estateId, recordId);
      this.assertOpen(
        await this.dayReport(m, estateId, record.date),
        record.date,
        today,
      );
      record.deletedAt = now;
      record.updatedAt = now;
      await m.getRepository(DailyPluckingRecordEntity).save(record);
      await this.revise(
        m,
        access,
        record.id,
        'delete',
        record.weightKg,
        null,
        reason.trim(),
        now,
      );
    });
    return { ok: true };
  }

  async history(
    actor: EstateActor,
    estateId: number,
    recordId: number,
  ): Promise<PublicRevision[]> {
    await this.access.forEstate(actor, estateId);
    const record = await this.db
      .getRepository(DailyPluckingRecordEntity)
      .findOne({ where: { id: recordId, estateId } });
    if (!record) throw new NotFoundException('Plucking record not found.');
    const rows = await this.db
      .getRepository(PluckingRecordRevisionEntity)
      .find({ where: { recordId }, order: { id: 'ASC' } });
    const names = await this.access.names(rows.map((r) => r.changedByUserId));
    return rows.map((r) => ({
      action: r.action,
      oldWeightKg: kg(r.oldWeightKg),
      newWeightKg: kg(r.newWeightKg),
      reason: r.reason,
      changedBy: {
        name: names.get(r.changedByUserId) ?? 'Unknown',
        role: r.changedByRole,
      },
      changedAt: r.changedAt.toISOString(),
    }));
  }

  /* ── shared with the reports service ─────────────────────── */

  /** The estate day's report, if one was submitted. */
  async dayReport(
    m: EntityManager,
    estateId: number,
    date: string,
  ): Promise<PluckingCompletionReportEntity | null> {
    return m
      .getRepository(PluckingCompletionReportEntity)
      .findOne({ where: { estateId, reportDate: date } });
  }

  /** The day's live (not deleted) records. */
  dayRecords(
    m: EntityManager,
    estateId: number,
    date: string,
  ): Promise<DailyPluckingRecordEntity[]> {
    return m.getRepository(DailyPluckingRecordEntity).find({
      where: { estateId, date, deletedAt: IsNull() },
      order: { id: 'ASC' },
    });
  }

  async toPublic(
    estateId: number,
    rows: DailyPluckingRecordEntity[],
    today: string,
  ): Promise<PublicPluckingRecord[]> {
    if (rows.length === 0) return [];
    const workers = new Map(
      (await this.workersOf(estateId)).map((w) => [w.id, w.name]),
    );
    const names = await this.access.names(rows.map((r) => r.recordedByUserId));
    const dates = [...new Set(rows.map((r) => r.date))];
    const reports = new Map(
      (
        await this.db
          .getRepository(PluckingCompletionReportEntity)
          .find({ where: { estateId, reportDate: In(dates) } })
      ).map((r) => [r.reportDate, r]),
    );
    return rows.map((r) => ({
      id: r.id,
      workerId: r.employeeId,
      workerName: workers.get(r.employeeId) ?? 'Unknown',
      date: r.date,
      weightKg: Number(r.weightKg),
      notes: r.notes,
      recordedAt: r.recordedAt.toISOString(),
      recordedBy: {
        name: names.get(r.recordedByUserId) ?? 'Unknown',
        role: r.managerId === null ? 'owner' : 'manager',
      },
      editable:
        r.deletedAt === null &&
        dayIsOpen(reports.get(r.date) ?? null, r.date, today),
      reportId: reports.get(r.date)?.id ?? null,
    }));
  }

  /* ── internals ───────────────────────────────────────────── */

  private assertOpen(
    report: PluckingCompletionReportEntity | null,
    date: string,
    today: string,
  ): void {
    if (dayIsOpen(report, date, today)) return;
    if (report) {
      throw new ConflictException(
        `${date} is in a ${report.status} completion report and can't be changed. The owner can return the report for correction.`,
      );
    }
    throw new ConflictException(
      date > today
        ? "A record can't be for a future day."
        : `Records older than ${EDIT_WINDOW_DAYS} days can't be added or changed.`,
    );
  }

  private async workersOf(estateId: number): Promise<PublicWorker[]> {
    const employees = await this.db.getRepository(EstateEmployee).find({
      where: { estate_id: estateId, role: 'plucking_employee' },
    });
    if (employees.length === 0) return [];
    const pluckers = await this.db
      .getRepository(PluckingEmployeeEntity)
      .find({ where: { employeeId: In(employees.map((e) => e.id)) } });
    const byEmployee = new Map(employees.map((e) => [e.id, e]));
    return pluckers.map((p) => {
      const e = byEmployee.get(p.employeeId)!;
      return {
        id: p.id,
        name: e.name,
        contactNumber: e.contact_number,
        isActive: e.is_active !== false,
      };
    });
  }

  /** A plucker of this estate (by `plucking_employees.id`), or 404. */
  private async findWorker(
    estateId: number,
    workerId: number,
  ): Promise<{ plucker: PluckingEmployeeEntity; employee: EstateEmployee }> {
    const plucker = await this.db
      .getRepository(PluckingEmployeeEntity)
      .findOne({ where: { id: workerId } });
    const employee = plucker
      ? await this.db.getRepository(EstateEmployee).findOne({
          where: {
            id: plucker.employeeId,
            estate_id: estateId,
            role: 'plucking_employee',
          },
        })
      : null;
    if (!plucker || !employee) throw new NotFoundException('Worker not found.');
    return { plucker, employee };
  }

  /** A live record of this estate with its day's lock held, read again after the lock. */
  private async lockedRecord(
    m: EntityManager,
    estateId: number,
    recordId: number,
  ): Promise<DailyPluckingRecordEntity> {
    const first = await this.findRecord(m, estateId, recordId);
    await lockDay(m, estateId, first.date);
    return this.findRecord(m, estateId, recordId);
  }

  /** A live record of this estate, or 404. */
  private async findRecord(
    m: EntityManager,
    estateId: number,
    recordId: number,
  ): Promise<DailyPluckingRecordEntity> {
    const record = await m.getRepository(DailyPluckingRecordEntity).findOne({
      where: { id: recordId, estateId, deletedAt: IsNull() },
    });
    if (!record) throw new NotFoundException('Plucking record not found.');
    return record;
  }

  private async revise(
    m: EntityManager,
    access: EstateAccess,
    recordId: number,
    action: 'create' | 'edit' | 'delete',
    oldWeight: string | null,
    newWeight: string | null,
    reason: string | null,
    now: Date,
  ): Promise<void> {
    await m.getRepository(PluckingRecordRevisionEntity).save(
      m.getRepository(PluckingRecordRevisionEntity).create({
        recordId,
        action,
        oldWeightKg: oldWeight,
        newWeightKg: newWeight,
        reason,
        changedByUserId: access.userId,
        changedByRole: access.role,
        changedAt: now,
      }),
    );
  }
}
