import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, type EntityManager, In, QueryFailedError } from 'typeorm';
import {
  NotificationEntity,
  type PluckingNotificationType,
} from '../dispatch/notification.entity';
import { EstateEntity } from '../estates/estate.entity';
import { DailyPluckingRecordEntity } from './daily-plucking-record.entity';
import type {
  ReportListQuery,
  ResubmitReportDto,
  SubmitReportDto,
} from './dto/plucking.dto';
import {
  type EstateAccess,
  type EstateActor,
  PluckingAccessService,
} from './plucking-access.service';
import {
  PluckingCompletionReportEntity,
  type PluckingReportStatus,
} from './plucking-completion-report.entity';
import { colomboToday, isRealDate } from './plucking-dates';
import {
  type PublicPluckingRecord,
  PluckingRecordsService,
  lockDay,
} from './plucking-records.service';
import { PluckingReportEventEntity } from './plucking-report-event.entity';

export interface PublicReport {
  id: number;
  estateId: number;
  estateName: string;
  date: string;
  totalKg: number;
  recordCount: number;
  status: PluckingReportStatus;
  notes: string | null;
  submittedAt: string | null;
  returnReason: string | null;
  returnedAt: string | null;
  resubmittedAt: string | null;
  reviewedAt: string | null;
}

export interface PublicReportEvent {
  action: PluckingReportEventEntity['action'];
  by: { name: string; role: 'owner' | 'manager' };
  at: string;
  reason: string | null;
  totalKg: number;
  recordCount: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const sumKg = (rows: DailyPluckingRecordEntity[]) =>
  round2(rows.reduce((s, r) => s + Number(r.weightKg), 0));

/**
 * #220: the manager submits an estate day to the owner; the owner reviews it, or returns it with
 * a reason, which reopens its records (at any age) until the manager submits it again. The total
 * and count are always the server's own sum of the day's live records. Every step is kept in
 * `plucking_report_events` and notifies the other side.
 */
@Injectable()
export class PluckingReportsService {
  constructor(
    private readonly db: DataSource,
    private readonly access: PluckingAccessService,
    private readonly records: PluckingRecordsService,
  ) {}

  async preview(actor: EstateActor, estateId: number, date: string) {
    await this.access.forEstate(actor, estateId);
    if (!isRealDate(date)) throw new BadRequestException('Give a real date.');
    const rows = await this.records.dayRecords(this.db.manager, estateId, date);
    const report = await this.records.dayReport(
      this.db.manager,
      estateId,
      date,
    );
    return {
      date,
      totalKg: sumKg(rows),
      recordCount: rows.length,
      workerCount: new Set(rows.map((r) => r.employeeId)).size,
      report: report ? { id: report.id, status: report.status } : null,
    };
  }

  async submit(
    actor: EstateActor,
    estateId: number,
    dto: SubmitReportDto,
    now = new Date(),
  ): Promise<PublicReport> {
    const access = this.asManager(await this.access.forEstate(actor, estateId));
    const date = dto.date;
    if (!isRealDate(date)) throw new BadRequestException('Give a real date.');
    if (date > colomboToday(now)) {
      throw new BadRequestException("A future day can't be reported.");
    }
    try {
      const report = await this.db.transaction(async (m) => {
        await lockDay(m, estateId, date);
        const existing = await this.records.dayReport(m, estateId, date);
        if (existing) {
          throw new ConflictException(
            existing.status === 'returned'
              ? `The owner returned the ${date} report: correct it and submit it again.`
              : `The ${date} report was already submitted.`,
          );
        }
        const rows = await this.nonEmptyDay(m, estateId, date);
        const repo = m.getRepository(PluckingCompletionReportEntity);
        const saved = await repo.save(
          repo.create({
            managerId: access.managerId!,
            estateId,
            reportDate: date,
            totalWeight: sumKg(rows).toFixed(2),
            recordCount: rows.length,
            status: 'submitted',
            notes: dto.notes?.trim() || null,
            submittedAt: now,
            submittedByUserId: access.userId,
            returnReason: null,
            returnedAt: null,
            returnedByUserId: null,
            resubmittedAt: null,
            reviewedAt: null,
            reviewedByUserId: null,
          }),
        );
        await this.attach(m, rows, saved.id);
        await this.event(m, saved, 'submitted', access, null, now);
        await this.notify(
          m,
          await this.access.ownerUserId(access.estate),
          'plucking_report_submitted',
          `Plucking report: ${access.estate.name}, ${date}`,
          `${sumKg(rows)} kg from ${rows.length} weighing(s) was submitted for your review.`,
          estateId,
          now,
        );
        return saved;
      });
      return this.toPublic(report, access.estate);
    } catch (err) {
      if (
        err instanceof QueryFailedError &&
        (err.driverError as { code?: string })?.code === '23505'
      ) {
        throw new ConflictException(
          `The ${date} report was already submitted.`,
        );
      }
      throw err;
    }
  }

  async resubmit(
    actor: EstateActor,
    estateId: number,
    reportId: number,
    dto: ResubmitReportDto,
    now = new Date(),
  ): Promise<PublicReport> {
    const access = this.asManager(await this.access.forEstate(actor, estateId));
    const report = await this.db.transaction(async (m) => {
      const report = await this.lockedReport(m, reportId, [estateId]);
      if (report.status !== 'returned') {
        throw new ConflictException(
          `Only a returned report can be submitted again; this one is ${report.status}.`,
        );
      }
      const rows = await this.nonEmptyDay(m, estateId, report.reportDate);
      report.totalWeight = sumKg(rows).toFixed(2);
      report.recordCount = rows.length;
      report.status = 'submitted';
      report.resubmittedAt = now;
      if (dto.notes !== undefined) report.notes = dto.notes?.trim() || null;
      await m.getRepository(PluckingCompletionReportEntity).save(report);
      await this.attach(m, rows, report.id);
      await this.event(m, report, 'resubmitted', access, null, now);
      await this.notify(
        m,
        await this.access.ownerUserId(access.estate),
        'plucking_report_resubmitted',
        `Corrected plucking report: ${access.estate.name}, ${report.reportDate}`,
        `The report you returned was corrected and submitted again: ${sumKg(rows)} kg from ${rows.length} weighing(s).`,
        estateId,
        now,
      );
      return report;
    });
    return this.toPublic(report, access.estate);
  }

  async returnReport(
    actor: EstateActor,
    reportId: number,
    reason: string,
    now = new Date(),
  ): Promise<PublicReport> {
    const { report, estate } = await this.ownerStep(
      actor,
      reportId,
      async (m, report, access) => {
        report.status = 'returned';
        report.returnReason = reason.trim();
        report.returnedAt = now;
        report.returnedByUserId = access.userId;
        await m.getRepository(PluckingCompletionReportEntity).save(report);
        await this.event(
          m,
          report,
          'returned',
          access,
          report.returnReason,
          now,
        );
        await this.notify(
          m,
          await this.access.managerUserId(report.managerId),
          'plucking_report_returned',
          `Plucking report returned: ${access.estate.name}, ${report.reportDate}`,
          `The owner sent it back for correction: ${report.returnReason}`,
          access.estate.id,
          now,
        );
      },
    );
    return this.toPublic(report, estate);
  }

  async review(
    actor: EstateActor,
    reportId: number,
    now = new Date(),
  ): Promise<PublicReport> {
    const { report, estate } = await this.ownerStep(
      actor,
      reportId,
      async (m, report, access) => {
        report.status = 'reviewed';
        report.reviewedAt = now;
        report.reviewedByUserId = access.userId;
        await m.getRepository(PluckingCompletionReportEntity).save(report);
        await this.event(m, report, 'reviewed', access, null, now);
        await this.notify(
          m,
          await this.access.managerUserId(report.managerId),
          'plucking_report_reviewed',
          `Plucking report reviewed: ${access.estate.name}, ${report.reportDate}`,
          `The owner reviewed the ${report.reportDate} report (${Number(report.totalWeight)} kg).`,
          access.estate.id,
          now,
        );
      },
    );
    return this.toPublic(report, estate);
  }

  async listForEstate(
    actor: EstateActor,
    estateId: number,
  ): Promise<PublicReport[]> {
    const access = await this.access.forEstate(actor, estateId);
    const rows = await this.db
      .getRepository(PluckingCompletionReportEntity)
      .find({ where: { estateId }, order: { reportDate: 'DESC', id: 'DESC' } });
    return rows.map((r) => this.toPublic(r, access.estate));
  }

  /** The owner's reports across all of their estates. */
  async listForOwner(
    actor: EstateActor,
    query: ReportListQuery,
  ): Promise<PublicReport[]> {
    if (actor.role !== 'Estate Owner') {
      throw new ForbiddenException(
        'Only estate owners can list reports across estates.',
      );
    }
    const estateIds = await this.access.ownedEstateIds(actor.userId);
    if (estateIds.length === 0) return [];
    const estates = new Map(
      (
        await this.db
          .getRepository(EstateEntity)
          .find({ where: { id: In(estateIds) } })
      ).map((e) => [e.id, e]),
    );
    const rows = await this.db
      .getRepository(PluckingCompletionReportEntity)
      .find({
        where: {
          estateId: In(estateIds),
          ...(query.status ? { status: query.status } : {}),
        },
        order: { reportDate: 'DESC', id: 'DESC' },
      });
    return rows.map((r) => this.toPublic(r, estates.get(r.estateId)!));
  }

  /** One report with its day's records and its steps, for the estate's owner or manager. */
  async detail(
    actor: EstateActor,
    reportId: number,
    now = new Date(),
  ): Promise<
    PublicReport & {
      records: PublicPluckingRecord[];
      events: PublicReportEvent[];
    }
  > {
    const report = await this.db
      .getRepository(PluckingCompletionReportEntity)
      .findOne({ where: { id: reportId } });
    if (!report) throw new NotFoundException('Report not found.');
    const access = await this.access
      .forEstate(actor, report.estateId)
      .catch((err: unknown) => {
        // another estate's report answers like a missing one
        if (err instanceof NotFoundException)
          throw new NotFoundException('Report not found.');
        throw err;
      });
    const rows = await this.records.dayRecords(
      this.db.manager,
      report.estateId,
      report.reportDate,
    );
    const events = await this.db
      .getRepository(PluckingReportEventEntity)
      .find({ where: { reportId }, order: { id: 'ASC' } });
    const names = await this.access.names(events.map((e) => e.byUserId));
    return {
      ...this.toPublic(report, access.estate),
      records: await this.records.toPublic(
        report.estateId,
        rows,
        colomboToday(now),
      ),
      events: events.map((e) => ({
        action: e.action,
        by: { name: names.get(e.byUserId) ?? 'Unknown', role: e.byRole },
        at: e.at.toISOString(),
        reason: e.reason,
        totalKg: Number(e.totalWeight),
        recordCount: e.recordCount,
      })),
    };
  }

  /* ── internals ───────────────────────────────────────────── */

  private asManager(access: EstateAccess): EstateAccess {
    if (access.role !== 'manager' || access.managerId === null) {
      throw new ForbiddenException(
        "Only the estate's manager submits plucking reports.",
      );
    }
    return access;
  }

  /** An owner's step on a submitted report of one of their estates (404 for anyone else's). */
  private async ownerStep(
    actor: EstateActor,
    reportId: number,
    apply: (
      m: EntityManager,
      report: PluckingCompletionReportEntity,
      access: EstateAccess,
    ) => Promise<void>,
  ): Promise<{ report: PluckingCompletionReportEntity; estate: EstateEntity }> {
    if (actor.role !== 'Estate Owner') {
      throw new ForbiddenException(
        'Only the estate owner reviews or returns plucking reports.',
      );
    }
    const estateIds = await this.access.ownedEstateIds(actor.userId);
    return this.db.transaction(async (m) => {
      const report = await this.lockedReport(m, reportId, estateIds);
      if (report.status !== 'submitted') {
        throw new ConflictException(
          `Only a submitted report can be reviewed or returned; this one is ${report.status}.`,
        );
      }
      const access = await this.access.forEstate(actor, report.estateId);
      await apply(m, report, access);
      return { report, estate: access.estate };
    });
  }

  /** The report, locked for this transaction with its day, if it belongs to one of `estateIds`; else 404. */
  private async lockedReport(
    m: EntityManager,
    reportId: number,
    estateIds: number[],
  ): Promise<PluckingCompletionReportEntity> {
    const repo = m.getRepository(PluckingCompletionReportEntity);
    const first = await repo.findOne({ where: { id: reportId } });
    if (!first || !estateIds.includes(first.estateId)) {
      throw new NotFoundException('Report not found.');
    }
    await lockDay(m, first.estateId, first.reportDate);
    const report = await repo.findOne({ where: { id: reportId } });
    if (!report) throw new NotFoundException('Report not found.');
    return report;
  }

  private async nonEmptyDay(
    m: EntityManager,
    estateId: number,
    date: string,
  ): Promise<DailyPluckingRecordEntity[]> {
    const rows = await this.records.dayRecords(m, estateId, date);
    if (rows.length === 0) {
      throw new BadRequestException(
        `There are no plucking records on ${date} to report.`,
      );
    }
    return rows;
  }

  private async attach(
    m: EntityManager,
    rows: DailyPluckingRecordEntity[],
    reportId: number,
  ): Promise<void> {
    const repo = m.getRepository(DailyPluckingRecordEntity);
    for (const r of rows) {
      if (r.completionReportId !== reportId) {
        r.completionReportId = reportId;
        await repo.save(r);
      }
    }
  }

  private async event(
    m: EntityManager,
    report: PluckingCompletionReportEntity,
    action: PluckingReportEventEntity['action'],
    access: EstateAccess,
    reason: string | null,
    now: Date,
  ): Promise<void> {
    const repo = m.getRepository(PluckingReportEventEntity);
    await repo.save(
      repo.create({
        reportId: report.id,
        action,
        byUserId: access.userId,
        byRole: access.role,
        at: now,
        reason,
        totalWeight: report.totalWeight,
        recordCount: report.recordCount,
      }),
    );
  }

  /** The other side's app inbox (`GET /mobile/notifications`), in the same transaction. */
  private async notify(
    m: EntityManager,
    userId: number | null,
    type: PluckingNotificationType,
    title: string,
    body: string,
    estateId: number,
    now: Date,
  ): Promise<void> {
    if (userId === null) return;
    const repo = m.getRepository(NotificationEntity);
    await repo.save(
      repo.create({
        userId,
        type,
        title: title.slice(0, 150),
        body,
        isRead: false,
        referenceId: estateId,
        referenceType: 'estate',
        createdAt: now,
      }),
    );
  }

  private toPublic(
    r: PluckingCompletionReportEntity,
    estate: EstateEntity,
  ): PublicReport {
    const iso = (d: Date | null) => (d ? d.toISOString() : null);
    return {
      id: r.id,
      estateId: r.estateId,
      estateName: estate.name,
      date: r.reportDate,
      totalKg: Number(r.totalWeight),
      recordCount: r.recordCount,
      status: r.status,
      notes: r.notes,
      submittedAt: iso(r.submittedAt),
      returnReason: r.returnReason,
      returnedAt: iso(r.returnedAt),
      resubmittedAt: iso(r.resubmittedAt),
      reviewedAt: iso(r.reviewedAt),
    };
  }
}
