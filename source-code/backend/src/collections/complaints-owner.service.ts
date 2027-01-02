import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, type EntityManager, Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { localDate } from '../dispatch/dispatch-map';
import { formatEstateId } from '../estates/estate-map';
import { EstateEntity } from '../estates/estate.entity';
import { SettlementEntity } from '../estates/settlement.entity';
import { FertilizerDeliveryEntity } from '../fertilizer/fertilizer-delivery.entity';
import { formatRequestId, parseRequestId } from '../fertilizer/fertilizer-map';
import { FertilizerRequestEntity } from '../fertilizer/fertilizer-request.entity';
import {
  type EstateActor,
  PluckingAccessService,
} from '../plucking/plucking-access.service';
import { gradedTotalKg, isGraded, toAppGrade } from './collection-map';
import { CollectionRecordEntity } from './collection-record.entity';
import {
  STEP_ACTIONS,
  UNRESOLVED,
  buildHistory,
  complaintCode,
  complaintHref,
  kindOf,
  parseComplaintId,
  weightGap,
  type ComplaintHistoryEntry,
  type ComplaintKind,
  type ComplaintStatus,
} from './complaint-map';
import {
  auditStep,
  tellManagersAbout,
  unresolvedComplaint,
  unresolvedFertilizerComplaint,
} from './complaint-steps';
import {
  REFUSAL_TEXT,
  checkedDescription,
  fertilizerClosed,
  fertilizerDeadline,
  lastDeliveredPart,
  monthSettled,
  partTime,
  refusal,
} from './complaint-windows';
import { ComplaintEntity } from './complaint.entity';

/** Who did a step, as the estate app says it: staff names stay inside the factory. */
export type OwnerSideLabel = 'You' | 'Factory' | 'Estate owner';

/** A complaint as the estate owner and the estate's manager see it. */
export interface OwnerComplaintView {
  id: string;
  kind: ComplaintKind;
  status: ComplaintStatus;
  raisedAt: string;
  raisedBy: OwnerSideLabel;
  description: string | null;
  estate: { id: string; name: string };
  /** weight complaints: the delivery and its weights (kg and grades only) */
  delivery: {
    id: string;
    date: string;
    estateKg: number;
    factoryKg: number;
    /** factory − estate, kg */
    diffKg: number;
    grades: { grade: string; kg: number }[];
  } | null;
  /** fertilizer complaints: the request and the delivered part the complaint is about */
  fertilizer: {
    requestId: string;
    item: string;
    deliveredKg: number;
    /** the last delivered part (the complaint is about the request, from that part) */
    part: { date: string; kg: number | null } | null;
    /** when a new complaint can no longer be raised on this request (ISO), decided by the server */
    complaintDeadline: string | null;
  } | null;
  history: {
    at: string;
    step: 'raised' | 'acknowledged' | 'resolved' | 'closed-by-regrading';
    by: OwnerSideLabel;
  }[];
  /** the factory's note when it resolved the complaint */
  finalNote: string | null;
  resolvedAt: string | null;
}

/** One graded delivery in the owner's list. */
export interface OwnerDeliveryRow {
  id: string;
  date: string;
  estateKg: number;
  factoryKg: number;
  diffKg: number;
  grades: { grade: string; kg: number }[];
  /** the delivery's latest complaint (an unresolved one first) */
  complaint: { id: string; status: ComplaintStatus } | null;
  /** true when the owner can raise a new weight complaint on it now */
  canComplain: boolean;
  /** why not, when it's closed: the month's payment is processed */
  closedReason: 'SETTLED' | null;
}

export interface OwnerDeliveriesPage {
  items: OwnerDeliveryRow[];
  total: number;
  page: number;
  pageSize: number;
}

export const OWNER_DELIVERIES_PAGE_SIZE = 20;

const OWNER_ONLY = () =>
  new ForbiddenException({
    statusCode: 403,
    error: 'Forbidden',
    code: 'OWNER_ONLY',
    message: 'Only the estate owner can raise a complaint.',
  });

const OWNER_ONLY_LIST = () =>
  new ForbiddenException({
    statusCode: 403,
    error: 'Forbidden',
    code: 'OWNER_ONLY',
    message: 'Only the estate owner can see this list.',
  });

/**
 * Complaints from the estate app (#208): an estate owner raises a weight complaint on their own
 * graded delivery (until that month's payment is processed) or a fertilizer complaint on their own
 * delivered request (for 48 hours after the last delivered part reached the server), and sees every
 * complaint on their estates. The estate's manager can read them but not raise one. Anyone else,
 * and any other estate, is 404. Staff are shown as "Factory", never by name; no prices or photos.
 * Raising changes no weight, stock, charge or payment.
 */
@Injectable()
export class ComplaintsOwnerService {
  constructor(
    @InjectRepository(ComplaintEntity)
    private readonly complaints: Repository<ComplaintEntity>,
    private readonly access: PluckingAccessService,
    private readonly audit: AuditService,
  ) {}

  private get m(): EntityManager {
    return this.complaints.manager;
  }

  /* ── the owner's graded deliveries ── */

  async deliveries(
    actor: EstateActor,
    estateId: number,
    page = 1,
  ): Promise<OwnerDeliveriesPage> {
    await this.access.forEstate(actor, estateId);
    if (actor.role !== 'Estate Owner') throw OWNER_ONLY_LIST();
    const records = (
      await this.m
        .getRepository(CollectionRecordEntity)
        .find({ where: { estateId } })
    )
      .filter((r) => isGraded(r))
      .sort(
        (a, b) =>
          b.collectionDate.localeCompare(a.collectionDate) ||
          b.id.localeCompare(a.id),
      );
    const p = Math.max(1, Math.floor(page));
    const slice = records.slice(
      (p - 1) * OWNER_DELIVERIES_PAGE_SIZE,
      p * OWNER_DELIVERIES_PAGE_SIZE,
    );
    const [settlements, complaints] = await Promise.all([
      this.m.getRepository(SettlementEntity).find({ where: { estateId } }),
      slice.length
        ? this.m.getRepository(ComplaintEntity).find({
            where: {
              type: 'weight_mismatch',
              collectionRecordId: In(slice.map((r) => r.id)),
            },
          })
        : Promise.resolve([] as ComplaintEntity[]),
    ]);
    return {
      items: slice.map((r) => {
        const mine = complaints
          .filter((c) => c.collectionRecordId === r.id)
          .sort(
            (a, b) =>
              Number(UNRESOLVED.includes(b.status)) -
                Number(UNRESOLVED.includes(a.status)) ||
              b.createdAt.getTime() - a.createdAt.getTime() ||
              b.id - a.id,
          );
        const latest = mine[0] ?? null;
        // only the settlements of the factory that took this delivery (an estate can supply two)
        const settled = monthSettled(
          settlements.filter((s) => s.factoryId === r.factoryId),
          estateId,
          r.collectionDate,
        );
        return {
          ...weightsOf(r),
          id: r.id,
          date: r.collectionDate,
          complaint: latest
            ? { id: complaintCode(latest.id), status: latest.status }
            : null,
          canComplain:
            !settled && !(latest && UNRESOLVED.includes(latest.status)),
          closedReason: settled ? 'SETTLED' : null,
        };
      }),
      total: records.length,
      page: p,
      pageSize: OWNER_DELIVERIES_PAGE_SIZE,
    };
  }

  /* ── raising ── */

  /** A weight complaint on the owner's own graded delivery; an open one is returned instead of a second. */
  async raiseWeight(
    actor: EstateActor,
    deliveryId: string,
    description: unknown,
  ): Promise<{ created: boolean; complaint: OwnerComplaintView }> {
    const found = await this.m
      .getRepository(CollectionRecordEntity)
      .findOne({ where: { id: deliveryId } });
    const notFound = () =>
      new NotFoundException(`No delivery "${deliveryId}".`);
    if (!found || found.estateId === null) throw notFound();
    await this.reach(actor, found.estateId, notFound);
    if (actor.role !== 'Estate Owner') throw OWNER_ONLY();
    const text = checkedDescription(description);
    const who = await this.ownerActor(actor);
    const result = await this.m.transaction(async (m) => {
      // one complaint per delivery: a second tap waits here, then finds the first one
      await m.query(
        `SELECT id FROM tea_collection_records WHERE id = $1 FOR UPDATE`,
        [found.id],
      );
      const record = await m
        .getRepository(CollectionRecordEntity)
        .findOne({ where: { id: found.id } });
      if (!record || record.estateId === null) throw notFound();
      const existing = await unresolvedComplaint(m, record.id);
      if (existing) return { created: false, complaint: existing };
      if (!isGraded(record) || gradedTotalKg(record) <= 0)
        throw refusal('NOT_GRADED', REFUSAL_TEXT.NOT_GRADED);
      const settlements = await m.getRepository(SettlementEntity).find({
        where: { estateId: record.estateId, factoryId: record.factoryId },
      });
      if (monthSettled(settlements, record.estateId, record.collectionDate))
        throw refusal('SETTLED', REFUSAL_TEXT.SETTLED);
      const repo = m.getRepository(ComplaintEntity);
      const complaint = await repo.save(
        repo.create({
          type: 'weight_mismatch',
          raisedByUserId: actor.userId,
          collectionRecordId: record.id,
          factoryId: record.factoryId,
          description: text,
          status: 'open',
        }),
      );
      const code = complaintCode(complaint.id);
      await m
        .getRepository(CollectionRecordEntity)
        .update(
          { id: record.id },
          { mismatch: { complaintId: code, note: text } },
        );
      await auditStep(
        this.audit,
        m,
        who,
        complaint.id,
        STEP_ACTIONS.weight.raisedByPerson,
        {
          details: `Delivery ${record.id} (raised by the estate owner): ${text}`,
          kind: 'weight',
          ...(record.factoryId ? { factoryId: record.factoryId } : {}),
        },
      );
      await tellManagersAbout(
        m,
        { sub: actor.userId, factoryId: record.factoryId },
        complaint,
        {
          title: `New weight complaint ${code}`,
          body: `${record.estateName}, delivery ${record.id} (${record.collectionDate}), raised by the estate owner: ${text}`,
        },
        { failSafe: false },
      );
      return { created: true, complaint };
    });
    return {
      created: result.created,
      complaint: await this.view(actor, result.complaint),
    };
  }

  /** A fertilizer complaint on the owner's own delivered request, within 48 hours of the last delivered part. */
  async raiseFertilizer(
    actor: EstateActor,
    requestRef: string,
    description: unknown,
    now: Date = new Date(),
  ): Promise<{ created: boolean; complaint: OwnerComplaintView }> {
    const id = /^\d+$/.test(requestRef)
      ? Number(requestRef)
      : parseRequestId(requestRef);
    const notFound = () =>
      new NotFoundException(`No fertilizer request "${requestRef}".`);
    const found = Number.isSafeInteger(id)
      ? await this.m
          .getRepository(FertilizerRequestEntity)
          .findOne({ where: { id } })
      : null;
    if (!found) throw notFound();
    await this.reach(actor, found.estateId, notFound);
    if (actor.role !== 'Estate Owner') throw OWNER_ONLY();
    const text = checkedDescription(description);
    const who = await this.ownerActor(actor);
    const result = await this.m.transaction(async (m) => {
      await m.query(
        `SELECT id FROM fertilizer_requests WHERE id = $1 FOR UPDATE`,
        [found.id],
      );
      const request = await m
        .getRepository(FertilizerRequestEntity)
        .findOne({ where: { id: found.id } });
      if (!request) throw notFound();
      const existing = await unresolvedFertilizerComplaint(m, request.id);
      if (existing) return { created: false, complaint: existing };
      const parts = await m
        .getRepository(FertilizerDeliveryEntity)
        .find({ where: { requestId: request.id } });
      const closed = fertilizerClosed(parts, now);
      if (closed) throw refusal(closed, REFUSAL_TEXT[closed]);
      const repo = m.getRepository(ComplaintEntity);
      const complaint = await repo.save(
        repo.create({
          type: 'fertilizer_quality',
          raisedByUserId: actor.userId,
          fertilizerRequestId: request.id,
          factoryId: request.factoryId,
          description: text,
          status: 'open',
        }),
      );
      const code = complaintCode(complaint.id);
      const ref = formatRequestId(request.id, new Date(request.createdAt));
      const last = lastDeliveredPart(parts);
      const estate = await m
        .getRepository(EstateEntity)
        .findOne({ where: { id: request.estateId } });
      await auditStep(
        this.audit,
        m,
        who,
        complaint.id,
        STEP_ACTIONS.fertilizer.raisedByPerson,
        {
          details: `${ref} ${request.item}${last ? `, delivered ${localDate(partTime(last)!)} (${last.deliveredQtyKg ?? '?'} kg)` : ''}: ${text}`,
          kind: 'fertilizer',
          ...(request.factoryId ? { factoryId: request.factoryId } : {}),
        },
      );
      await tellManagersAbout(
        m,
        { sub: actor.userId, factoryId: request.factoryId },
        complaint,
        {
          title: `New fertilizer complaint ${code}`,
          body: `${estate?.name ?? 'Estate'}, ${request.item} (${ref}), raised by the estate owner: ${text}`,
        },
        { failSafe: false },
      );
      return { created: true, complaint };
    });
    return {
      created: result.created,
      complaint: await this.view(actor, result.complaint),
    };
  }

  /* ── reading ── */

  /** Every complaint on the caller's estates (both kinds), newest first. */
  async list(
    actor: EstateActor,
    filter: { estateId?: number; status?: ComplaintStatus | 'unresolved' } = {},
  ): Promise<OwnerComplaintView[]> {
    const estateIds = await this.estateIds(actor, filter.estateId);
    if (estateIds.length === 0) return [];
    const [records, requests] = await Promise.all([
      this.m
        .getRepository(CollectionRecordEntity)
        .find({ where: { estateId: In(estateIds) } }),
      this.m
        .getRepository(FertilizerRequestEntity)
        .find({ where: { estateId: In(estateIds) } }),
    ]);
    const [weight, fertilizer] = await Promise.all([
      records.length
        ? this.m.getRepository(ComplaintEntity).find({
            where: {
              type: 'weight_mismatch',
              collectionRecordId: In(records.map((r) => r.id)),
            },
          })
        : Promise.resolve([] as ComplaintEntity[]),
      requests.length
        ? this.m.getRepository(ComplaintEntity).find({
            where: {
              type: 'fertilizer_quality',
              fertilizerRequestId: In(requests.map((r) => r.id)),
            },
          })
        : Promise.resolve([] as ComplaintEntity[]),
    ]);
    const rows = [...weight, ...fertilizer]
      .filter((c) =>
        filter.status === undefined
          ? true
          : filter.status === 'unresolved'
            ? UNRESOLVED.includes(c.status)
            : c.status === filter.status,
      )
      .sort(
        (a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id,
      );
    const out: OwnerComplaintView[] = [];
    for (const c of rows) out.push(await this.view(actor, c));
    return out;
  }

  /** One complaint on the caller's estates; anything else is 404. */
  async detail(actor: EstateActor, code: string): Promise<OwnerComplaintView> {
    const notFound = () => new NotFoundException(`No complaint "${code}".`);
    const id = parseComplaintId(code);
    const c =
      id === null
        ? null
        : await this.m
            .getRepository(ComplaintEntity)
            .findOne({ where: { id } });
    if (!c) throw notFound();
    const estateId = await this.estateOf(c);
    if (estateId === null) throw notFound();
    await this.reach(actor, estateId, notFound);
    return this.view(actor, c);
  }

  /* ── helpers ── */

  /** The estate, if the caller owns or manages it; its 404 becomes the given one. */
  private async reach(
    actor: EstateActor,
    estateId: number,
    notFound: () => NotFoundException,
  ): Promise<EstateEntity> {
    try {
      return (await this.access.forEstate(actor, estateId)).estate;
    } catch (err) {
      if (err instanceof NotFoundException) throw notFound();
      throw err;
    }
  }

  private async estateIds(
    actor: EstateActor,
    estateId?: number,
  ): Promise<number[]> {
    if (estateId !== undefined) {
      await this.access.forEstate(actor, estateId);
      return [estateId];
    }
    if (actor.role === 'Estate Owner')
      return this.access.ownedEstateIds(actor.userId);
    const manager = await this.access.managerOf(actor.userId);
    if (!manager || manager.estate_id === null)
      throw new ForbiddenException("You aren't assigned to an estate.");
    return [manager.estate_id];
  }

  /** The owner as the audit log's actor (their name, role Estate Owner). */
  private async ownerActor(actor: EstateActor) {
    const name =
      (await this.access.names([actor.userId])).get(actor.userId) ?? actor.role;
    return { name, role: actor.role, sub: actor.userId };
  }

  private async estateOf(c: ComplaintEntity): Promise<number | null> {
    if (c.type === 'fertilizer_quality') {
      const r = c.fertilizerRequestId
        ? await this.m
            .getRepository(FertilizerRequestEntity)
            .findOne({ where: { id: c.fertilizerRequestId } })
        : null;
      return r?.estateId ?? null;
    }
    const record = c.collectionRecordId
      ? await this.m
          .getRepository(CollectionRecordEntity)
          .findOne({ where: { id: c.collectionRecordId } })
      : null;
    return record?.estateId ?? null;
  }

  private async view(
    actor: EstateActor,
    c: ComplaintEntity,
  ): Promise<OwnerComplaintView> {
    const kind = kindOf(c.type);
    const entries = await this.audit.forRecord(complaintHref(c.id));
    const history = buildHistory(c, '', entries);
    // who raised it: the estate owner (role in the "raised" audit row), or the factory
    const raisedByOwner = entries.some(
      (e) =>
        e.action === STEP_ACTIONS[kind].raisedByPerson && isEstateSide(e.role),
    );
    const label = (estateSide: boolean): OwnerSideLabel =>
      !estateSide
        ? 'Factory'
        : actor.role === 'Estate Owner'
          ? 'You'
          : 'Estate owner';
    const final = [...history]
      .reverse()
      .find((h) => h.kind === 'resolved' || h.kind === 'closed-regrade');
    const base = {
      id: complaintCode(c.id),
      kind,
      status: c.status,
      raisedAt: c.createdAt.toISOString(),
      raisedBy: label(raisedByOwner),
      description: c.description,
      history: history.map((h) => ({
        at: h.at,
        step: stepOf(h.kind),
        by: label(
          h.kind === 'raised-person' ? raisedByOwner : isEstateSide(h.role),
        ),
      })),
      finalNote: c.status === 'resolved' && final ? (final.note ?? null) : null,
      resolvedAt: c.status === 'resolved' && final ? final.at : null,
    };
    if (kind === 'fertilizer') {
      const r = c.fertilizerRequestId
        ? await this.m
            .getRepository(FertilizerRequestEntity)
            .findOne({ where: { id: c.fertilizerRequestId } })
        : null;
      const [estate, parts] = await Promise.all([
        r
          ? this.m
              .getRepository(EstateEntity)
              .findOne({ where: { id: r.estateId } })
          : null,
        r
          ? this.m
              .getRepository(FertilizerDeliveryEntity)
              .find({ where: { requestId: r.id } })
          : Promise.resolve([] as FertilizerDeliveryEntity[]),
      ]);
      const last = lastDeliveredPart(parts);
      const deadline = fertilizerDeadline(parts);
      return {
        ...base,
        estate: {
          id: r ? formatEstateId(r.estateId) : '',
          name: estate?.name ?? '',
        },
        delivery: null,
        fertilizer: r
          ? {
              requestId: formatRequestId(r.id, new Date(r.createdAt)),
              item: r.item,
              deliveredKg: Number(r.deliveredQtyKg),
              part: last
                ? {
                    date: localDate(partTime(last)!),
                    kg:
                      last.deliveredQtyKg === null
                        ? null
                        : Number(last.deliveredQtyKg),
                  }
                : null,
              complaintDeadline: deadline ? deadline.toISOString() : null,
            }
          : null,
      };
    }
    const record = c.collectionRecordId
      ? await this.m
          .getRepository(CollectionRecordEntity)
          .findOne({ where: { id: c.collectionRecordId } })
      : null;
    return {
      ...base,
      estate: {
        id: record?.estateId ? formatEstateId(record.estateId) : '',
        name: record?.estateName ?? '',
      },
      delivery: record
        ? { id: record.id, date: record.collectionDate, ...weightsOf(record) }
        : null,
      fertilizer: null,
    };
  }
}

const isEstateSide = (role: string): boolean =>
  role === 'Estate Owner' || role === 'Estate Manager';

function stepOf(
  kind: ComplaintHistoryEntry['kind'],
): OwnerComplaintView['history'][number]['step'] {
  switch (kind) {
    case 'acknowledged':
      return 'acknowledged';
    case 'resolved':
      return 'resolved';
    case 'closed-regrade':
      return 'closed-by-regrading';
    default:
      return 'raised';
  }
}

/** Kg and grades only: no prices, payments or the grader's name. */
function weightsOf(record: CollectionRecordEntity) {
  const estateKg = Number(record.weightKg);
  const factoryKg = Math.round(gradedTotalKg(record) * 100) / 100;
  return {
    estateKg,
    factoryKg,
    diffKg: weightGap(estateKg, factoryKg).diffKg,
    grades: (record.gradeLines ?? []).map((l) => ({
      grade: toAppGrade(l.grade),
      kg: Number(l.weightKg),
    })),
  };
}
