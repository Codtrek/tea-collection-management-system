import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, type EntityManager, Repository } from 'typeorm';
import { levelAtLeast } from '../auth/permissions';
import { actorFactoryId } from '../auth/session-check';
import { AuditLogEntity } from '../audit/audit-log.entity';
import { AuditService } from '../audit/audit.service';
import { DispatchAccessService } from '../dispatch/dispatch-access.service';
import { localDate } from '../dispatch/dispatch-map';
import { holderIds } from '../inbox/portal-inbox';
import { User } from '../users/user.entity';
import { gradedTotalKg, gradingState, toAppStatus } from './collection-map';
import { CollectionRecordEntity } from './collection-record.entity';
import { CollectionSettingsService } from './collection-settings.service';
import { type Actor } from './collections.service';
import {
  COMPLAINT_ACTIONS,
  GRADER_ACTIONS,
  UNRESOLVED,
  buildHistory,
  canResolve,
  complaintCode,
  complaintHref,
  parseComplaintId,
  raisedBy,
  weightGap,
  type ComplaintStatus,
  type PublicComplaint,
  type PublicComplaintRow,
} from './complaint-map';
import {
  auditStep,
  tellManagers,
  tellOwnerResolved,
  unresolvedComplaint,
} from './complaint-steps';
import { ComplaintEntity } from './complaint.entity';

export interface ComplaintFilters {
  /** 'unresolved' = open or acknowledged */
  status?: ComplaintStatus | 'unresolved';
  estateId?: number;
  /** raised on or after / on or before (factory dates, YYYY-MM-DD) */
  from?: string;
  to?: string;
}

/**
 * Weight complaints (#208): the Complaints page under Collections. Raising, acknowledging and
 * resolving never change a weight or a payment: a wrong weight is fixed through grading's own
 * correction flow, which the page links to. Every read and write is limited to the caller's
 * factory; another factory's complaint or delivery answers 404.
 */
@Injectable()
export class ComplaintsService {
  constructor(
    @InjectRepository(ComplaintEntity)
    private readonly complaints: Repository<ComplaintEntity>,
    @InjectRepository(CollectionRecordEntity)
    private readonly records: Repository<CollectionRecordEntity>,
    private readonly settings: CollectionSettingsService,
    private readonly access: DispatchAccessService,
    private readonly audit: AuditService,
  ) {}

  /** Open or acknowledged weight complaints of one factory (the dashboard's figure). */
  openCount(factoryId: number): Promise<number> {
    return this.complaints.count({
      where: {
        factoryId,
        type: 'weight_mismatch',
        status: In(UNRESOLVED),
      },
    });
  }

  async list(
    filters: ComplaintFilters,
    actor: Actor,
  ): Promise<PublicComplaintRow[]> {
    const factoryId = actorFactoryId(actor);
    const status =
      filters.status === 'unresolved'
        ? In(UNRESOLVED)
        : (filters.status ?? undefined);
    const rows = await this.complaints.find({
      where: {
        factoryId,
        type: 'weight_mismatch',
        ...(status ? { status } : {}),
      },
      order: { createdAt: 'DESC', id: 'DESC' },
    });
    const inRange = rows.filter((c) => {
      const day = localDate(c.createdAt);
      return (
        (!filters.from || day >= filters.from) &&
        (!filters.to || day <= filters.to)
      );
    });
    const deliveryIds = [
      ...new Set(
        inRange.map((c) => c.collectionRecordId).filter((id) => id !== null),
      ),
    ];
    const records = deliveryIds.length
      ? await this.records.find({ where: { id: In(deliveryIds), factoryId } })
      : [];
    const byId = new Map(records.map((r) => [r.id, r]));
    const people = await this.peopleOf(inRange);
    const raisers = await this.personRaised(inRange.map((c) => c.id));
    return inRange
      .map((c) => {
        const record = c.collectionRecordId
          ? byId.get(c.collectionRecordId)
          : undefined;
        if (!record) return null;
        if (
          filters.estateId !== undefined &&
          record.estateId !== filters.estateId
        )
          return null;
        return this.row(
          c,
          record,
          people.get(c.raisedByUserId) ?? 'Unknown',
          raisers.has(c.id) ? 'person' : 'system',
        );
      })
      .filter((r): r is PublicComplaintRow => r !== null);
  }

  async detail(code: string, actor: Actor): Promise<PublicComplaint> {
    const factoryId = actorFactoryId(actor);
    const complaint = await this.find(code, factoryId);
    return this.toPublic(complaint, actor);
  }

  /**
   * A person raises a weight complaint on a delivery. One open complaint per delivery: when one
   * is open or acknowledged it is returned instead (created: false), so a repeated tap never
   * makes two — the delivery row is locked while this runs.
   */
  async raise(
    deliveryId: string,
    description: string,
    actor: Actor,
  ): Promise<{ created: boolean; complaint: PublicComplaint }> {
    const factoryId = actorFactoryId(actor);
    const text = description.trim();
    if (text.length < 3)
      throw new BadRequestException('Describe the weight problem.');
    const result = await this.complaints.manager.transaction(async (m) => {
      await m.query(
        `SELECT id FROM tea_collection_records WHERE id = $1 AND factory_id = $2 FOR UPDATE`,
        [deliveryId, factoryId],
      );
      const record = await m
        .getRepository(CollectionRecordEntity)
        .findOne({ where: { id: deliveryId, factoryId } });
      if (!record)
        throw new NotFoundException(`No collection record "${deliveryId}".`);
      const existing = await unresolvedComplaint(m, record.id);
      if (existing) return { created: false, complaint: existing };
      if (gradedTotalKg(record) <= 0)
        throw new ConflictException(
          'Grade this delivery first: a weight complaint compares the estate and factory weights.',
        );
      if (!actor.sub) throw new ForbiddenException('Sign in again.');
      const repo = m.getRepository(ComplaintEntity);
      const complaint = await repo.save(
        repo.create({
          type: 'weight_mismatch',
          raisedByUserId: actor.sub,
          collectionRecordId: record.id,
          factoryId: record.factoryId ?? factoryId,
          description: text,
          status: 'open',
        }),
      );
      await m.getRepository(CollectionRecordEntity).update(
        { id: record.id },
        {
          mismatch: { complaintId: complaintCode(complaint.id), note: text },
        },
      );
      await auditStep(
        this.audit,
        m,
        actor,
        complaint.id,
        COMPLAINT_ACTIONS.raisedByPerson,
        { details: `Delivery ${record.id}: ${text}` },
      );
      await tellManagers(m, actor, complaint, record, { failSafe: false });
      return { created: true, complaint };
    });
    return {
      created: result.created,
      complaint: await this.toPublic(result.complaint, actor),
    };
  }

  async acknowledge(code: string, actor: Actor): Promise<PublicComplaint> {
    const factoryId = actorFactoryId(actor);
    const complaint = await this.complaints.manager.transaction(async (m) => {
      const c = await this.lock(m, code, factoryId);
      if (c.status !== 'open')
        throw new ConflictException(
          c.status === 'resolved'
            ? 'This complaint is already resolved.'
            : 'This complaint is already acknowledged.',
        );
      c.status = 'acknowledged';
      await m.getRepository(ComplaintEntity).save(c);
      await auditStep(
        this.audit,
        m,
        actor,
        c.id,
        COMPLAINT_ACTIONS.acknowledged,
      );
      return c;
    });
    return this.toPublic(complaint, actor);
  }

  /**
   * Resolve with a required note. Never by the person who graded the delivery or raised the
   * complaint. Changes no weight and no payment; the estate owner gets one notice.
   */
  async resolve(
    code: string,
    note: string,
    actor: Actor,
  ): Promise<PublicComplaint> {
    const factoryId = actorFactoryId(actor);
    const text = note.trim();
    if (text.length < 3)
      throw new BadRequestException('Write what was found and done.');
    const complaint = await this.complaints.manager.transaction(async (m) => {
      const c = await this.lock(m, code, factoryId);
      if (c.status === 'resolved')
        throw new ConflictException('This complaint is already resolved.');
      const record = await this.recordOf(m, c, factoryId);
      const who = await this.whoCanResolve(m, c, record, actor);
      if (!who.allowed)
        throw new ForbiddenException(
          who.who.length
            ? `${who.reason} It can be resolved by: ${who.who.join(', ')}.`
            : who.reason,
        );
      c.status = 'resolved';
      await m.getRepository(ComplaintEntity).save(c);
      await auditStep(this.audit, m, actor, c.id, COMPLAINT_ACTIONS.resolved, {
        reason: text,
      });
      await tellOwnerResolved(m, c, record);
      return c;
    });
    return this.toPublic(complaint, actor);
  }

  /* ── reads ── */

  private async find(code: string, factoryId: number) {
    const id = parseComplaintId(code);
    const c =
      id === null
        ? null
        : await this.complaints.findOne({
            where: { id, factoryId, type: 'weight_mismatch' },
          });
    if (!c) throw new NotFoundException(`No complaint "${code}".`);
    return c;
  }

  /** The complaint in this factory, row-locked for the step; 404 otherwise. */
  private async lock(
    m: EntityManager,
    code: string,
    factoryId: number,
  ): Promise<ComplaintEntity> {
    const id = parseComplaintId(code);
    if (id !== null)
      await m.query(
        `SELECT id FROM complaints WHERE id = $1 AND factory_id = $2 FOR UPDATE`,
        [id, factoryId],
      );
    const c =
      id === null
        ? null
        : await m.getRepository(ComplaintEntity).findOne({
            where: { id, factoryId, type: 'weight_mismatch' },
          });
    if (!c) throw new NotFoundException(`No complaint "${code}".`);
    return c;
  }

  private async recordOf(
    m: EntityManager,
    c: ComplaintEntity,
    factoryId: number,
  ): Promise<CollectionRecordEntity> {
    const record = c.collectionRecordId
      ? await m
          .getRepository(CollectionRecordEntity)
          .findOne({ where: { id: c.collectionRecordId, factoryId } })
      : null;
    if (!record)
      throw new NotFoundException(`No complaint "${complaintCode(c.id)}".`);
    return record;
  }

  private async toPublic(
    c: ComplaintEntity,
    actor: Actor,
  ): Promise<PublicComplaint> {
    const factoryId = actorFactoryId(actor);
    const m = this.complaints.manager;
    const record = await this.recordOf(m, c, factoryId);
    const [people, entries, settings, level, who] = await Promise.all([
      this.peopleOf([c]),
      this.audit.forRecord(complaintHref(c.id)),
      // the complaint's own factory's tolerance (F8a); it is the caller's, or recordOf was a 404
      this.settings.get(c.factoryId ?? factoryId),
      this.access.levelFor(actor, 'collection'),
      this.whoCanResolve(m, c, record, actor),
    ]);
    const raiserName = people.get(c.raisedByUserId) ?? 'Unknown';
    const history = buildHistory(c, raiserName, entries);
    const row = this.row(c, record, raiserName, raisedBy(history));
    const tolerancePct = settings.mismatchTolerancePct;
    return {
      ...row,
      tolerancePct,
      overTolerance: row.diffPct !== null && row.diffPct > tolerancePct,
      photos: record.photos ?? [],
      delivery: {
        ...row.delivery,
        status: toAppStatus(record.status),
        graded: gradingState(record) !== null,
      },
      history,
      canAcknowledge: c.status === 'open' && levelAtLeast(level, 'edit'),
      canResolve: who,
    };
  }

  private row(
    c: ComplaintEntity,
    record: CollectionRecordEntity,
    raisedByName: string,
    by: 'system' | 'person',
  ): PublicComplaintRow {
    const estateKg = Number(record.weightKg);
    const factoryKg = Math.round(gradedTotalKg(record) * 100) / 100;
    return {
      id: complaintCode(c.id),
      status: c.status,
      raisedAt: c.createdAt.toISOString(),
      raisedBy: by,
      raisedByName,
      delivery: {
        id: record.id,
        date: record.collectionDate,
        estateId: record.estateId,
        estateName: record.estateName,
      },
      estateKg,
      factoryKg,
      ...weightGap(estateKg, factoryKg),
      description: c.description,
    };
  }

  /** Who may resolve, and who can (Collections approve, minus the blocked people). */
  private async whoCanResolve(
    m: EntityManager,
    c: ComplaintEntity,
    record: CollectionRecordEntity,
    actor: Actor,
  ) {
    const factoryId = actorFactoryId(actor);
    const [graders, holders, level, byPerson] = await Promise.all([
      m.getRepository(AuditLogEntity).find({
        where: {
          recordHref: `/collections/${record.id}`,
          action: In(GRADER_ACTIONS),
        },
      }),
      holderIds(m, factoryId, { module: 'collection', level: 'approve' }),
      this.access.levelFor(actor, 'collection'),
      m.getRepository(AuditLogEntity).findOne({
        where: {
          recordHref: complaintHref(c.id),
          action: COMPLAINT_ACTIONS.raisedByPerson,
        },
      }),
    ]);
    const names = holders.length
      ? await m.getRepository(User).find({ where: { id: In(holders) } })
      : [];
    return canResolve({
      status: c.status,
      actorId: actor.sub,
      actorCanApprove: levelAtLeast(level, 'approve'),
      graderIds: new Set(
        graders.map((g) => g.userId).filter((id): id is number => id !== null),
      ),
      raisedById: c.raisedByUserId,
      raisedBy: byPerson ? 'person' : 'system',
      holders: new Map(names.map((u) => [u.id, u.name])),
    });
  }

  private async peopleOf(
    rows: Pick<ComplaintEntity, 'raisedByUserId'>[],
  ): Promise<Map<number, string>> {
    const ids = [...new Set(rows.map((r) => r.raisedByUserId))];
    if (ids.length === 0) return new Map();
    const users = await this.complaints.manager
      .getRepository(User)
      .find({ where: { id: In(ids) } });
    return new Map(users.map((u) => [u.id, u.name]));
  }

  /** Complaint ids that a person raised (they have a "raised by a person" audit row). */
  private async personRaised(ids: number[]): Promise<Set<number>> {
    if (ids.length === 0) return new Set();
    const rows = await this.complaints.manager
      .getRepository(AuditLogEntity)
      .find({
        where: {
          recordHref: In(ids.map(complaintHref)),
          action: COMPLAINT_ACTIONS.raisedByPerson,
        },
      });
    const out = new Set<number>();
    for (const r of rows) {
      const id = parseComplaintId((r.recordHref ?? '').split('/').pop() ?? '');
      if (id !== null) out.add(id);
    }
    return out;
  }
}
