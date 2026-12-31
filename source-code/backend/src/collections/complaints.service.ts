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
import { FactoryEmployee } from '../users/factory-employee.entity';
import { User } from '../users/user.entity';
import { CollectionAgentEntity } from '../dispatch/collection-agent.entity';
import { EstateEntity } from '../estates/estate.entity';
import { FertilizerChargeEntity } from '../fertilizer/fertilizer-charge.entity';
import { FertilizerDeliveryEntity } from '../fertilizer/fertilizer-delivery.entity';
import {
  formatRequestId,
  PAYMENT_METHOD_LABEL,
} from '../fertilizer/fertilizer-map';
import { FertilizerRequestEntity } from '../fertilizer/fertilizer-request.entity';
import { gradedTotalKg, gradingState, toAppStatus } from './collection-map';
import { CollectionRecordEntity } from './collection-record.entity';
import { CollectionSettingsService } from './collection-settings.service';
import { type Actor } from './collections.service';
import {
  COMPLAINT_ACTIONS,
  FERTILIZER_APPROVER_ACTIONS,
  FERTILIZER_HANDOVER_ACTIONS,
  GRADER_ACTIONS,
  MODULE_OF,
  RAISED_BY_PERSON_ACTIONS,
  STEP_ACTIONS,
  TYPE_OF,
  UNRESOLVED,
  buildHistory,
  canResolve,
  canResolveFertilizer,
  complaintCode,
  complaintHref,
  kindOf,
  parseComplaintId,
  raisedBy,
  weightGap,
  type CanResolve,
  type ComplaintKind,
  type ComplaintStatus,
  type FertilizerComplaintPart,
  type FertilizerComplaintRow,
  type PublicComplaint,
  type PublicComplaintRow,
  type PublicFertilizerComplaint,
  type PublicWeightComplaint,
  type WeightComplaintRow,
} from './complaint-map';
import {
  auditStep,
  tellManagers,
  tellOwner,
  unresolvedComplaint,
  type OwnerNoticeSubject,
} from './complaint-steps';
import { lastDeliveredPart, partTime } from './complaint-windows';
import { ComplaintEntity } from './complaint.entity';

const MODULE_LABEL: Record<ComplaintKind, string> = {
  weight: 'Collections',
  fertilizer: 'Fertilizer',
};

export interface ComplaintFilters {
  /** only one kind; both when left out (each only with view on its module) */
  type?: ComplaintKind;
  /** 'unresolved' = open or acknowledged */
  status?: ComplaintStatus | 'unresolved';
  estateId?: number;
  /** raised on or after / on or before (factory dates, YYYY-MM-DD) */
  from?: string;
  to?: string;
}

/**
 * Complaints (#208): the Complaints page under Collections. Two kinds, each under its own
 * permissions: weight complaints (Collections) and fertilizer complaints (Fertilizer); view reads,
 * edit acknowledges, approve resolves, and a kind the caller can't view answers 404. Raising,
 * acknowledging and resolving never change a weight, stock, a charge or a payment: those are fixed
 * on their own pages, which the complaint links to. Every read and write is limited to the
 * caller's factory; another factory's complaint or delivery answers 404.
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
    const kinds = (await this.visibleKinds(actor)).filter(
      (k) => filters.type === undefined || filters.type === k,
    );
    if (kinds.length === 0) return [];
    const status =
      filters.status === 'unresolved'
        ? In(UNRESOLVED)
        : (filters.status ?? undefined);
    const rows = await this.complaints.find({
      where: {
        factoryId,
        type: In(kinds.map((k) => TYPE_OF[k])),
        ...(status ? { status } : {}),
      },
      order: { createdAt: 'DESC', id: 'DESC' },
    });
    const inRange = rows
      .filter((c) => {
        const day = localDate(c.createdAt);
        return (
          (!filters.from || day >= filters.from) &&
          (!filters.to || day <= filters.to)
        );
      })
      .sort(
        (a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id,
      );
    const weight = inRange.filter((c) => c.type === 'weight_mismatch');
    const fertilizer = inRange.filter((c) => c.type === 'fertilizer_quality');
    const deliveryIds = [
      ...new Set(
        weight.map((c) => c.collectionRecordId).filter((id) => id !== null),
      ),
    ];
    const records = deliveryIds.length
      ? await this.records.find({ where: { id: In(deliveryIds), factoryId } })
      : [];
    const byId = new Map(records.map((r) => [r.id, r]));
    const people = await this.peopleOf(inRange);
    const raisers = await this.personRaised(weight.map((c) => c.id));
    const fertilizerRows = await this.fertilizerRows(fertilizer, factoryId);
    return inRange
      .map((c): PublicComplaintRow | null => {
        if (c.type === 'fertilizer_quality') {
          const row = fertilizerRows.get(c.id);
          if (!row) return null;
          if (
            filters.estateId !== undefined &&
            row.estate.id !== filters.estateId
          )
            return null;
          return {
            ...row,
            raisedByName: people.get(c.raisedByUserId) ?? 'Unknown',
          };
        }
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
    const complaint = await this.find(code, factoryId, actor);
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
  ): Promise<{ created: boolean; complaint: PublicWeightComplaint }> {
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
      complaint: await this.toPublicWeight(result.complaint, actor),
    };
  }

  async acknowledge(code: string, actor: Actor): Promise<PublicComplaint> {
    const factoryId = actorFactoryId(actor);
    const complaint = await this.complaints.manager.transaction(async (m) => {
      const c = await this.lock(m, code, factoryId, actor);
      const kind = kindOf(c.type);
      if (!levelAtLeast(await this.levelOf(actor, kind), 'edit'))
        throw new ForbiddenException(
          `Acknowledging needs ${MODULE_LABEL[kind]} edit permission.`,
        );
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
        STEP_ACTIONS[kind].acknowledged,
        { kind },
      );
      await tellOwner(
        m,
        c,
        'acknowledged',
        await this.noticeSubject(m, c, factoryId),
        actor,
      );
      return c;
    });
    return this.toPublic(complaint, actor);
  }

  /**
   * Resolve with a required note. A weight complaint never by the person who graded the delivery or
   * raised it; a fertilizer complaint never by a person who approved the request, handed it over or
   * delivered it. Changes no weight, stock, charge or payment; the estate owner gets one notice.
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
      const c = await this.lock(m, code, factoryId, actor);
      if (c.status === 'resolved')
        throw new ConflictException('This complaint is already resolved.');
      const kind = kindOf(c.type);
      const who =
        kind === 'weight'
          ? await this.whoCanResolve(
              m,
              c,
              await this.recordOf(m, c, factoryId),
              actor,
            )
          : await this.whoCanResolveFertilizer(
              m,
              await this.requestOf(m, c, factoryId),
              c,
              actor,
            );
      if (!who.allowed)
        throw new ForbiddenException(
          who.who.length
            ? `${who.reason} It can be resolved by: ${who.who.join(', ')}.`
            : who.reason,
        );
      c.status = 'resolved';
      await m.getRepository(ComplaintEntity).save(c);
      await auditStep(this.audit, m, actor, c.id, STEP_ACTIONS[kind].resolved, {
        reason: text,
        kind,
      });
      await tellOwner(
        m,
        c,
        'resolved',
        await this.noticeSubject(m, c, factoryId),
        actor,
      );
      return c;
    });
    return this.toPublic(complaint, actor);
  }

  /* ── reads ── */

  /** The kinds the caller may view: weight with Collections view, fertilizer with Fertilizer view. */
  async visibleKinds(actor: Actor): Promise<ComplaintKind[]> {
    const out: ComplaintKind[] = [];
    for (const kind of ['weight', 'fertilizer'] as const)
      if (levelAtLeast(await this.levelOf(actor, kind), 'view')) out.push(kind);
    return out;
  }

  private levelOf(actor: Actor, kind: ComplaintKind) {
    return this.access.levelFor(actor, MODULE_OF[kind]);
  }

  /** The complaint in this factory, of a kind the caller may view; 404 otherwise. */
  private async find(code: string, factoryId: number, actor: Actor) {
    const id = parseComplaintId(code);
    const c =
      id === null
        ? null
        : await this.complaints.findOne({ where: { id, factoryId } });
    if (!c || !(await this.visibleKinds(actor)).includes(kindOf(c.type)))
      throw new NotFoundException(`No complaint "${code}".`);
    return c;
  }

  /** The complaint in this factory, of a kind the caller may view, row-locked for the step; 404 otherwise. */
  private async lock(
    m: EntityManager,
    code: string,
    factoryId: number,
    actor: Actor,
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
        : await m
            .getRepository(ComplaintEntity)
            .findOne({ where: { id, factoryId } });
    if (!c || !(await this.visibleKinds(actor)).includes(kindOf(c.type)))
      throw new NotFoundException(`No complaint "${code}".`);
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

  private toPublic(c: ComplaintEntity, actor: Actor): Promise<PublicComplaint> {
    return c.type === 'fertilizer_quality'
      ? this.toPublicFertilizer(c, actor)
      : this.toPublicWeight(c, actor);
  }

  private async toPublicWeight(
    c: ComplaintEntity,
    actor: Actor,
  ): Promise<PublicWeightComplaint> {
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
  ): WeightComplaintRow {
    const estateKg = Number(record.weightKg);
    const factoryKg = Math.round(gradedTotalKg(record) * 100) / 100;
    return {
      kind: 'weight',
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

  /* ── fertilizer complaints ── */

  private async requestOf(
    m: EntityManager,
    c: ComplaintEntity,
    factoryId: number,
  ): Promise<FertilizerRequestEntity> {
    const request = c.fertilizerRequestId
      ? await m
          .getRepository(FertilizerRequestEntity)
          .findOne({ where: { id: c.fertilizerRequestId, factoryId } })
      : null;
    if (!request)
      throw new NotFoundException(`No complaint "${complaintCode(c.id)}".`);
    return request;
  }

  /** List rows for fertilizer complaints, keyed by complaint id; requests of other factories drop out. */
  private async fertilizerRows(
    rows: ComplaintEntity[],
    factoryId: number,
  ): Promise<Map<number, Omit<FertilizerComplaintRow, 'raisedByName'>>> {
    const out = new Map<number, Omit<FertilizerComplaintRow, 'raisedByName'>>();
    if (rows.length === 0) return out;
    const m = this.complaints.manager;
    const ids = [
      ...new Set(
        rows.map((c) => c.fertilizerRequestId).filter((id) => id !== null),
      ),
    ];
    const requests = ids.length
      ? await m
          .getRepository(FertilizerRequestEntity)
          .find({ where: { id: In(ids), factoryId } })
      : [];
    const byId = new Map(requests.map((r) => [r.id, r]));
    const estateIds = [...new Set(requests.map((r) => r.estateId))];
    const estates = estateIds.length
      ? await m
          .getRepository(EstateEntity)
          .find({ where: { id: In(estateIds) } })
      : [];
    const estateName = new Map(estates.map((e) => [e.id, e.name]));
    const parts = ids.length
      ? await m
          .getRepository(FertilizerDeliveryEntity)
          .find({ where: { requestId: In(ids) } })
      : [];
    for (const c of rows) {
      const r = c.fertilizerRequestId ? byId.get(c.fertilizerRequestId) : null;
      if (!r) continue;
      const last = lastDeliveredPart(parts.filter((p) => p.requestId === r.id));
      const at = last ? partTime(last) : null;
      out.set(c.id, {
        kind: 'fertilizer',
        id: complaintCode(c.id),
        status: c.status,
        raisedAt: c.createdAt.toISOString(),
        raisedBy: 'person',
        estate: { id: r.estateId, name: estateName.get(r.estateId) ?? '' },
        request: {
          id: formatRequestId(r.id, new Date(r.createdAt)),
          item: r.item,
          deliveredKg: Number(r.deliveredQtyKg),
          deliveredOn: at ? localDate(at) : null,
        },
        description: c.description,
      });
    }
    return out;
  }

  private async toPublicFertilizer(
    c: ComplaintEntity,
    actor: Actor,
  ): Promise<PublicFertilizerComplaint> {
    const factoryId = actorFactoryId(actor);
    const m = this.complaints.manager;
    const request = await this.requestOf(m, c, factoryId);
    const [row, people, entries, level, who, deliveries, charges] =
      await Promise.all([
        this.fertilizerRows([c], factoryId).then((r) => r.get(c.id)!),
        this.peopleOf([c]),
        this.audit.forRecord(complaintHref(c.id)),
        this.levelOf(actor, 'fertilizer'),
        this.whoCanResolveFertilizer(m, request, c, actor),
        m
          .getRepository(FertilizerDeliveryEntity)
          .find({ where: { requestId: request.id } }),
        m
          .getRepository(FertilizerChargeEntity)
          .find({ where: { fertilizerRequestId: request.id } }),
      ]);
    const raiserName = people.get(c.raisedByUserId) ?? 'Unknown';
    const agents = await this.agentNames(
      deliveries.map((d) => d.pickupAgentId),
    );
    const parts = [...deliveries]
      .filter((d) => d.cancelledAt === null || d.outcome !== null)
      .sort((a, b) => a.attemptNo - b.attemptNo)
      .map((d): FertilizerComplaintPart => {
        const at = partTime(d);
        return {
          attemptNo: d.attemptNo,
          scheduledDate: d.scheduledDate,
          outcome: d.outcome,
          deliveredKg:
            d.deliveredQtyKg === null ? null : Number(d.deliveredQtyKg),
          recordedAt: at ? at.toISOString() : null,
          agentName:
            d.pickupAgentId === null
              ? null
              : (agents.get(d.pickupAgentId) ?? null),
          handoverBy: d.handoverBy,
          handoverAt: d.handoverAt ? d.handoverAt.toISOString() : null,
          handoverKg: d.handoverQtyKg === null ? null : Number(d.handoverQtyKg),
          ownerName: d.ownerName,
          ownerConfirmedAt: d.ownerConfirmedAt
            ? d.ownerConfirmedAt.toISOString()
            : null,
        };
      });
    const last = lastDeliveredPart(deliveries);
    const charged = charges.reduce(
      (sum, ch) => sum + Number(ch.totalCharge),
      0,
    );
    return {
      ...row,
      raisedByName: raiserName,
      request: {
        ...row.request,
        status: request.status,
        quantityKg: Number(request.quantityKg),
        approvedKg:
          request.approvedQtyKg === null ? null : Number(request.approvedQtyKg),
        ratePerKg:
          request.ratePerKg === null ? null : Number(request.ratePerKg),
        chargedRs: Math.round(charged * 100) / 100,
        paymentMethod: PAYMENT_METHOD_LABEL[request.paymentMethod],
      },
      part: last
        ? (parts.find((p) => p.attemptNo === last.attemptNo) ?? null)
        : null,
      parts,
      history: buildHistory(c, raiserName, entries),
      canAcknowledge: c.status === 'open' && levelAtLeast(level, 'edit'),
      canResolve: who,
    };
  }

  /** Agent id → the agent's name (their factory employee profile). */
  private async agentNames(
    agentIds: (number | null)[],
  ): Promise<Map<number, string>> {
    const ids = [...new Set(agentIds.filter((id) => id !== null))];
    if (ids.length === 0) return new Map();
    const m = this.complaints.manager;
    const agents = await m
      .getRepository(CollectionAgentEntity)
      .find({ where: { id: In(ids) } });
    const staff = agents.length
      ? await m
          .getRepository(FactoryEmployee)
          .find({ where: { id: In(agents.map((a) => a.employeeId)) } })
      : [];
    const name = new Map(staff.map((s) => [s.id, s.name]));
    return new Map(agents.map((a) => [a.id, name.get(a.employeeId) ?? '']));
  }

  /** The logins of the agents who delivered a part of the request. */
  private async agentUserIds(
    m: EntityManager,
    deliveries: FertilizerDeliveryEntity[],
  ): Promise<Set<number>> {
    const ids = [
      ...new Set(
        deliveries
          .filter((d) => d.outcome === 'delivered' || d.outcome === 'partial')
          .map((d) => d.pickupAgentId)
          .filter((id) => id !== null),
      ),
    ];
    if (ids.length === 0) return new Set();
    const agents = await m
      .getRepository(CollectionAgentEntity)
      .find({ where: { id: In(ids) } });
    const staff = agents.length
      ? await m
          .getRepository(FactoryEmployee)
          .find({ where: { id: In(agents.map((a) => a.employeeId)) } })
      : [];
    return new Set(staff.map((s) => s.user_id));
  }

  /** Who may resolve a fertilizer complaint (Fertilizer approve, minus the blocked people). */
  private async whoCanResolveFertilizer(
    m: EntityManager,
    request: FertilizerRequestEntity,
    c: ComplaintEntity,
    actor: Actor,
  ): Promise<CanResolve> {
    const factoryId = actorFactoryId(actor);
    const href = `/fertilizer/requests/${formatRequestId(request.id, new Date(request.createdAt))}`;
    const userIdsOf = (rows: AuditLogEntity[]) =>
      new Set(
        rows.map((r) => r.userId).filter((id): id is number => id !== null),
      );
    const [approvers, handovers, deliveries, holders, level] =
      await Promise.all([
        m.getRepository(AuditLogEntity).find({
          where: { recordHref: href, action: In(FERTILIZER_APPROVER_ACTIONS) },
        }),
        m.getRepository(AuditLogEntity).find({
          where: { recordHref: href, action: In(FERTILIZER_HANDOVER_ACTIONS) },
        }),
        m
          .getRepository(FertilizerDeliveryEntity)
          .find({ where: { requestId: request.id } }),
        holderIds(m, factoryId, { module: 'fertilizer', level: 'approve' }),
        this.levelOf(actor, 'fertilizer'),
      ]);
    const names = holders.length
      ? await m.getRepository(User).find({ where: { id: In(holders) } })
      : [];
    return canResolveFertilizer({
      status: c.status,
      actorId: actor.sub,
      actorCanApprove: levelAtLeast(level, 'approve'),
      approverIds: userIdsOf(approvers),
      handoverIds: userIdsOf(handovers),
      agentIds: await this.agentUserIds(m, deliveries),
      holders: new Map(names.map((u) => [u.id, u.name])),
    });
  }

  /** What the owner's notice names: the delivery, or the request's item and ref. */
  private async noticeSubject(
    m: EntityManager,
    c: ComplaintEntity,
    factoryId: number,
  ): Promise<OwnerNoticeSubject> {
    if (c.type === 'fertilizer_quality') {
      const r = await this.requestOf(m, c, factoryId);
      return {
        kind: 'fertilizer',
        estateId: r.estateId,
        what: `${r.item} (${formatRequestId(r.id, new Date(r.createdAt))})`,
      };
    }
    const record = await this.recordOf(m, c, factoryId);
    return {
      kind: 'weight',
      estateId: record.estateId,
      what: `your delivery of ${record.collectionDate} (${record.id})`,
    };
  }

  /** Complaint ids that a person raised (they have a "raised by a person" audit row). */
  private async personRaised(ids: number[]): Promise<Set<number>> {
    if (ids.length === 0) return new Set();
    const rows = await this.complaints.manager
      .getRepository(AuditLogEntity)
      .find({
        where: {
          recordHref: In(ids.map(complaintHref)),
          action: In(RAISED_BY_PERSON_ACTIONS),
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
