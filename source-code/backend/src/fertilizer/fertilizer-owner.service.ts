import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { EntityManager } from 'typeorm';
import { Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { localDate } from '../dispatch/dispatch-map';
import {
  NotificationEntity,
  type NotificationType,
} from '../dispatch/notification.entity';
import { EstateEntity } from '../estates/estate.entity';
import { EstateMembershipEntity } from '../estates/estate-membership.entity';
import { formatEstateId } from '../estates/estate-map';
import { RouteEntity } from '../estates/route.entity';
import {
  type EstateActor,
  PluckingAccessService,
} from '../plucking/plucking-access.service';
import { EstateEmployee } from '../users/estate-employee.entity';
import { fertilizerOutstanding } from './fertilizer-balance';
import { FertilizerChargeEntity } from './fertilizer-charge.entity';
import { FertilizerDeliveryEntity } from './fertilizer-delivery.entity';
import { paymentMethodLockReason, paymentStatus } from './fertilizer-flow';
import { FertilizerItemPriceEntity } from './fertilizer-item-price.entity';
import { type FlowActor, logEvent, moveTo } from './fertilizer-journal';
import {
  formatChargeId,
  formatRequestId,
  PAYMENT_METHOD_LABEL,
  parseRequestId,
  type PaymentMethod,
} from './fertilizer-map';
import { rejectedByOwner, waitingForOwner } from './fertilizer-owner-step';
import { SupplyItemEntity } from './supply-item.entity';
import {
  isNoChargeRate,
  itemKey,
  kindOf,
  resolveOrderLines,
  findItemByName,
  deactivatedAfterRequestMessage,
  type SupplyItemKind,
} from './supply-item-rules';
import { FertilizerPaymentEntity } from './fertilizer-payment.entity';
import { FertilizerRequestEventEntity } from './fertilizer-request-event.entity';
import { FertilizerRequestEntity } from './fertilizer-request.entity';
import { pickPrice, writeOrder } from './fertilizer-request.service';
import { round2 } from './fertilizer-stock-ledger.service';
import { complaintCode, UNRESOLVED } from '../collections/complaint-map';
import {
  fertilizerClosed,
  fertilizerDeadline,
} from '../collections/complaint-windows';
import { ComplaintEntity } from '../collections/complaint.entity';

/**
 * One item as the estate app shows it before asking: an active item of the asking factory's item
 * list (#192), with today's price.
 */
export interface OwnerPrice {
  item: string;
  /**
   * false: no price is in force today; the price fields are then null. A fertilizer item can't be
   * asked for then; a beneficiary item can, free (`noCharge`)
   */
  priceSet: boolean;
  /** Rs per kg: what approval will fix on the request if the price doesn't change before then */
  ratePerKg: number | null;
  unit: 'kg' | 'bag' | null;
  bagSizeKg: number | null;
  pricePerUnit: number | null;
  effectiveDate: string | null;
  /** #192 PR 2: 'Fertilizer' or 'Beneficiary' (rice, dhal and so on) */
  kind: SupplyItemKind;
  /** a beneficiary item's category (Food, Rice, Other); null for fertilizer */
  category: string | null;
  description: string | null;
  /** a beneficiary item with no price today: given free, shown as "No charge" */
  noCharge: boolean;
  /** whether it can be asked for now: priced, or `noCharge` */
  canOrder: boolean;
}

/** Why an estate can't ask for fertilizer yet: a fixed code next to the message, for the app. */
export type AskingRefusal = 'ESTATE_INACTIVE' | 'NO_ROUTE' | 'NOT_APPROVED';

function refusal(code: AskingRefusal, message: string) {
  return new BadRequestException({
    statusCode: 400,
    error: 'Bad Request',
    code,
    message,
  });
}

/** A request as its estate's owner and manager see it: no stock, batches or staff internals. */
export interface OwnerRequestView {
  id: string;
  orderRef: string | null;
  estateId: string;
  estateName: string;
  item: string;
  quantityKg: number;
  approvedQtyKg: number | null;
  deliveredQtyKg: number;
  /** the request's status at the factory */
  status: string;
  /** #192 PR 2: the item's kind ('Fertilizer' or 'Beneficiary') */
  kind: SupplyItemKind;
  /**
   * true when nothing will be charged: approved as "No charge", or (before approval) a beneficiary
   * item with no price today. The price fields are then null and `estimatedRs` is 0
   */
  noCharge: boolean;
  /** what the estate app shows: the owner's step first, then the factory's status */
  stage: string;
  askedBy: 'Estate manager' | 'Estate owner' | 'Factory';
  /** the owner's step, for a manager's request only */
  ownerApproval: 'pending' | 'approved' | 'rejected' | null;
  /** true when the signed-in user is this estate's owner and the request waits for them */
  canDecide: boolean;
  /** the label: 'Deduct from tea payment', 'Cash' or 'Bank transfer' */
  paymentMethod: string;
  paymentMethodCode: PaymentMethod;
  /** why the factory can no longer change it (after pickup); null = it still may */
  paymentMethodLock: string | null;
  /** Rs/kg fixed at the factory's approval; null before it */
  ratePerKg: number | null;
  /** today's price, until approval fixes one */
  priceNowPerKg: number | null;
  /** the expected cost: approved (or asked) kg × the fixed (or today's) price */
  estimatedRs: number | null;
  /** the owner's or the factory's reason for a rejection or a partial approval */
  reason: string | null;
  /** the day the factory plans to deliver, while a delivery is open */
  deliveryDate: string | null;
  requestedAt: string;
  timeline: { at: string; action: string; by: string }[];
  /** the request's latest complaint (an unresolved one first), or null (#208) */
  complaint: {
    id: string;
    status: 'open' | 'acknowledged' | 'resolved';
  } | null;
  /**
   * when a fertilizer complaint can no longer be raised: 48 hours after the last delivered part
   * reached the server (ISO); null before anything is delivered. Decided by the server.
   */
  complaintDeadline: string | null;
  /** true when the owner can raise a complaint now (delivered, in time, none unresolved) */
  canComplain: boolean;
}

export interface OwnerCharge {
  id: string;
  requestId: string | null;
  item: string | null;
  quantityKg: number;
  ratePerKg: number;
  totalRs: number;
  paymentMethod: string;
  /** Pending deduction, Deducted, Paid, Part paid or Unpaid (the portal's payment badge) */
  status: string;
  chargedOn: string;
}

export interface OwnerChargesView {
  estates: {
    estateId: string;
    estateName: string;
    chargedRs: number;
    recoveredRs: number;
    paidRs: number;
    outstandingRs: number;
    charges: OwnerCharge[];
  }[];
  outstandingRs: number;
}

export interface OwnerOrderResult {
  orderRef: string;
  /** true when this was a repeated tap: the same order already exists and nothing new was made */
  repeated: boolean;
  /** a manager's order waits for the estate owner before the factory sees it */
  waitingForOwner: boolean;
  requests: OwnerRequestView[];
}

/** An identical order within this window is the same tap again, not a new order. */
const REPEAT_WINDOW_MS = 10 * 60 * 1000;
/** `pg_advisory_xact_lock(key1, estateId)`: one new estate-app order per estate at a time. */
const ORDER_LOCK_KEY = 222_001;
const STAFF_ROLES = new Set(['Officer', 'Manager', 'Administrator']);

/** #192 PR 2: "Fertilizer request", "Beneficiary item request", or both, by the order's items. */
export function askLabel(kinds: readonly SupplyItemKind[]): string {
  const ben = kinds.includes('Beneficiary');
  const fert = kinds.includes('Fertilizer');
  if (ben && fert) return 'Fertilizer and beneficiary item request';
  return ben ? 'Beneficiary item request' : 'Fertilizer request';
}

const notFound = (id: string | number) =>
  new NotFoundException(`No fertilizer request "${id}".`);

/**
 * The estate app's fertilizer API (#222): today's prices (the asking factory's own, F8a), asking,
 * the owner's approval or rejection of a manager's request, the owner's choice of payment method
 * (when asking or when approving a manager's request; none = deduct from the tea payment; the
 * factory may change it until pickup), the estate's requests and what the owner owes. Owners reach
 * only their own estates and managers only the estate they manage (`PluckingAccessService`);
 * anything else is 404.
 *
 * Decided for later (not built): an owner-side delivery confirmation (the agent's phone is the
 * delivery record) and owner pickup at the store.
 */
@Injectable()
export class FertilizerOwnerService {
  constructor(
    @InjectRepository(FertilizerRequestEntity)
    private readonly requests: Repository<FertilizerRequestEntity>,
    @InjectRepository(EstateEntity)
    private readonly estates: Repository<EstateEntity>,
    @InjectRepository(RouteEntity)
    private readonly routes: Repository<RouteEntity>,
    @InjectRepository(EstateMembershipEntity)
    private readonly memberships: Repository<EstateMembershipEntity>,
    @InjectRepository(FertilizerItemPriceEntity)
    private readonly prices: Repository<FertilizerItemPriceEntity>,
    @InjectRepository(FertilizerChargeEntity)
    private readonly charges: Repository<FertilizerChargeEntity>,
    @InjectRepository(FertilizerPaymentEntity)
    private readonly payments: Repository<FertilizerPaymentEntity>,
    @InjectRepository(FertilizerDeliveryEntity)
    private readonly deliveries: Repository<FertilizerDeliveryEntity>,
    @InjectRepository(FertilizerRequestEventEntity)
    private readonly events: Repository<FertilizerRequestEventEntity>,
    @InjectRepository(EstateEmployee)
    private readonly employees: Repository<EstateEmployee>,
    private readonly access: PluckingAccessService,
    private readonly audit: AuditService,
  ) {}

  /* ── Prices ─────────────────────────────────────────────────────── */

  /**
   * Today's prices of the factory that gets this estate's requests (F8a: each factory has its own).
   * Ownership is checked first, so someone else's estate is 404 with no reason; an estate that
   * can't ask yet gets the same refusal (and code) as asking. Never another factory's prices.
   */
  async listPrices(
    actor: EstateActor,
    estateId: number,
    now: Date = new Date(),
    /** #192 PR 2: only items of this kind; none = both kinds */
    kind?: SupplyItemKind,
  ): Promise<OwnerPrice[]> {
    const { estate } = await this.access.forEstate(actor, estateId);
    const factoryId = await this.askingFactory(estate);
    const all = await this.currentPrices(localDate(now), factoryId);
    return kind ? all.filter((p) => p.kind === kind) : all;
  }

  /**
   * The factory that gets this estate's requests: the factory of its route, when the estate is an
   * approved supplier there. One check for the price list and for asking, so the two never disagree.
   */
  private async askingFactory(estate: EstateEntity): Promise<number> {
    if (estate.status !== 'active') {
      throw refusal('ESTATE_INACTIVE', `${estate.name} is not active.`);
    }
    if (estate.routeId === null) {
      throw refusal(
        'NO_ROUTE',
        `${estate.name} has no route yet — fertilizer is delivered on the estate's route.`,
      );
    }
    const route = await this.routes.findOne({ where: { id: estate.routeId } });
    const supplier =
      route &&
      (await this.memberships.findOne({
        where: {
          estateId: estate.id,
          factoryId: route.factoryId,
          status: 'approved',
        },
      }));
    if (!route || !supplier) {
      throw refusal(
        'NOT_APPROVED',
        `${estate.name} doesn't supply the factory of its route yet.`,
      );
    }
    return route.factoryId;
  }

  /**
   * One factory's active items (#192) and today's price for each, sorted by name. A fertilizer item
   * with no price in force is listed as not set (it can't be asked for); a beneficiary item with no
   * price is free ("No charge") and can be. Inactive items are left out; never another factory's.
   */
  private async currentPrices(
    today: string,
    factoryId: number,
  ): Promise<OwnerPrice[]> {
    const [rows, items] = await Promise.all([
      this.prices.find({ where: { factoryId } }),
      this.requests.manager
        .getRepository(SupplyItemEntity)
        .find({ where: { factoryId } }),
    ]);
    const mine = rows.filter((r) => r.factoryId === factoryId);
    return items
      .filter((i) => i.factoryId === factoryId && i.active)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((i): OwnerPrice => {
        const p = pickPrice(
          mine.filter((r) => itemKey(r.item) === itemKey(i.name)),
          today,
        );
        const about = {
          kind: i.kind,
          category: i.category,
          description: i.description,
        };
        if (!p) {
          const noCharge = i.kind === 'Beneficiary';
          return {
            item: i.name,
            priceSet: false,
            ratePerKg: null,
            unit: null,
            bagSizeKg: null,
            pricePerUnit: null,
            effectiveDate: null,
            ...about,
            noCharge,
            canOrder: noCharge,
          };
        }
        return {
          item: i.name,
          priceSet: true,
          ratePerKg: Number(p.ratePerKg),
          unit: p.unit ?? 'kg',
          bagSizeKg:
            p.bagSizeKg === null || p.bagSizeKg === undefined
              ? null
              : Number(p.bagSizeKg),
          pricePerUnit: Number(p.pricePerUnit ?? p.ratePerKg),
          effectiveDate: p.effectiveDate,
          ...about,
          noCharge: false,
          canOrder: true,
        };
      });
  }

  /* ── Asking ─────────────────────────────────────────────────────── */

  /**
   * The owner's order goes straight to the factory; a manager's waits for the owner (and the owner
   * is told). The factory is the one whose route the estate is on, as for a phoned-in order.
   */
  async create(
    actor: EstateActor,
    estateId: number,
    input: {
      items: { item: string; quantityKg: number }[];
      reason?: string;
      /** the owner's choice (decision 4); a manager can't choose; none = deduct */
      paymentMethod?: PaymentMethod;
    },
    now: Date = new Date(),
  ): Promise<OwnerOrderResult> {
    const { estate } = await this.access.forEstate(actor, estateId);
    // the same check as the price list: one place, so the two can never disagree
    const factoryId = await this.askingFactory(estate);
    if (input.items.length === 0) {
      throw new BadRequestException('Add at least one item.');
    }
    // #192 PR 2: active items of the asking factory only, under their exact names
    const resolved = await resolveOrderLines(
      this.requests.manager.getRepository(SupplyItemEntity),
      factoryId,
      input.items.map((i) => ({
        item: i.item,
        quantityKg: round2(i.quantityKg),
      })),
      'owner',
    );
    if ('problem' in resolved) throw new BadRequestException(resolved.problem);
    const items = resolved.lines.map((l) => ({
      item: l.item,
      quantityKg: l.quantityKg,
    }));
    if (items.some((i) => !(i.quantityKg > 0))) {
      throw new BadRequestException('Each quantity must be more than 0 kg.');
    }
    // fertilizer needs a price today; a beneficiary item may be free ("No charge")
    const orderable = new Set(
      (await this.currentPrices(localDate(now), factoryId))
        .filter((p) => p.canOrder)
        .map((p) => p.item),
    );
    const unpriced = items.find((i) => !orderable.has(i.item));
    if (unpriced) {
      throw new BadRequestException(
        `"${unpriced.item}" has no price yet, so it can't be requested.`,
      );
    }

    const isManager = actor.role === 'Estate Manager';
    let requestedBy: number | null = null;
    if (isManager) {
      const manager = await this.access.managerOf(actor.userId);
      if (!manager) {
        throw new ForbiddenException("You aren't assigned to an estate.");
      }
      requestedBy = manager.employee_id;
    }
    if (isManager && input.paymentMethod !== undefined) {
      throw new ForbiddenException(
        'Only the estate owner chooses the payment method.',
      );
    }
    const method: PaymentMethod = input.paymentMethod ?? 'deduct';
    const flow = await this.flowActor(actor, factoryId);
    const reason = input.reason?.trim() || undefined;

    const result = await this.requests.manager.transaction(async (em) => {
      // two taps at once: the second waits here, then finds the first one's order
      await em.query('SELECT pg_advisory_xact_lock($1, $2)', [
        ORDER_LOCK_KEY,
        estate.id,
      ]);
      const same = await this.findRepeat(
        em,
        estate.id,
        requestedBy,
        items,
        method,
        now,
      );
      if (same) return { ...same, repeated: true };

      const order = await writeOrder(em, {
        estate,
        factoryId,
        items,
        paymentMethod: method,
        reason,
        origin: 'mobile',
        actor: flow,
        now,
        requestedBy,
        ownerStatus: isManager ? 'pending' : 'approved',
        action: isManager
          ? 'Requested by the estate manager — waiting for the owner'
          : 'Requested by the owner',
      });
      const what = items.map((i) => `${i.item} ${i.quantityKg} kg`).join(', ');
      if (isManager) {
        await this.notify(em, await this.access.ownerUserId(estate), {
          type: 'fertilizer_approval',
          title: `${askLabel(resolved.lines.map((l) => l.supplyItem.kind))} to approve`,
          body: `${flow.name} asked for ${what} for ${estate.name}. Approve it to send it to the factory, or reject it with a reason.`,
          estateId: estate.id,
          dedupeKey: `fert-owner-ask:${order.orderRef}`,
          now,
        });
      }
      await this.audit.recordOrThrow(
        { name: flow.name, role: actor.role, sub: actor.userId },
        {
          action: isManager
            ? 'Asked for fertilizer (waiting for the estate owner)'
            : 'Requested fertilizer from the estate app',
          module: 'Fertilizer',
          record: order.orderRef,
          details: `${estate.name} — ${what}`,
          // a manager's order isn't the factory's until the owner approves it
          ...(isManager
            ? {}
            : { factoryId, recordHref: '/fertilizer/requests' }),
        },
        em,
      );
      return { ...order, repeated: false };
    });

    return {
      orderRef: result.orderRef,
      repeated: result.repeated,
      waitingForOwner: isManager,
      requests: await Promise.all(
        result.ids.map(async (id) =>
          this.view(actor, await this.load(id), now),
        ),
      ),
    };
  }

  /**
   * The same asker's identical order on this estate, made in the last few minutes and not yet
   * decided by anyone: the same tap again.
   */
  private async findRepeat(
    em: EntityManager,
    estateId: number,
    requestedBy: number | null,
    items: { item: string; quantityKg: number }[],
    method: PaymentMethod,
    now: Date,
  ): Promise<{ orderRef: string; ids: number[] } | null> {
    const since = now.getTime() - REPEAT_WINDOW_MS;
    const recent = (
      await em
        .getRepository(FertilizerRequestEntity)
        .find({ where: { estateId, origin: 'mobile' } })
    ).filter(
      (r) =>
        r.orderRef !== null &&
        (r.requestedBy ?? null) === requestedBy &&
        r.paymentMethod === method &&
        new Date(r.createdAt).getTime() >= since,
    );
    const key = (rows: { item: string; quantityKg: number }[]) =>
      rows
        .map((r) => `${r.item}|${round2(r.quantityKg)}`)
        .sort()
        .join(';');
    const wanted = key(items);
    for (const orderRef of new Set(recent.map((r) => r.orderRef!))) {
      const lines = recent.filter((r) => r.orderRef === orderRef);
      const undecided = lines.every(
        (r) => r.status === 'Requested' && r.ownerStatus !== 'rejected',
      );
      const same =
        key(
          lines.map((r) => ({
            item: r.item,
            quantityKg: Number(r.quantityKg),
          })),
        ) === wanted;
      if (undecided && same) {
        return { orderRef, ids: lines.map((r) => r.id).sort((a, b) => a - b) };
      }
    }
    return null;
  }

  /* ── The owner's decision on a manager's request ───────────────── */

  /** The owner may choose the payment method here (decision 4); none = leave it (deduct). */
  async approve(
    actor: EstateActor,
    formattedId: string,
    paymentMethod?: PaymentMethod,
    now: Date = new Date(),
  ): Promise<OwnerRequestView> {
    return this.decide(
      actor,
      formattedId,
      'approve',
      undefined,
      now,
      paymentMethod,
    );
  }

  async reject(
    actor: EstateActor,
    formattedId: string,
    reason: string,
    now: Date = new Date(),
  ): Promise<OwnerRequestView> {
    const why = (reason ?? '').trim();
    if (!why) throw new BadRequestException('A reason is required.');
    return this.decide(actor, formattedId, 'reject', why, now);
  }

  private async decide(
    actor: EstateActor,
    formattedId: string,
    decision: 'approve' | 'reject',
    reason: string | undefined,
    now: Date,
    paymentMethod?: PaymentMethod,
  ): Promise<OwnerRequestView> {
    if (actor.role !== 'Estate Owner') {
      throw new ForbiddenException(
        'Only the estate owner can approve or reject this request.',
      );
    }
    const request = await this.loadFor(actor, formattedId);
    const { estate } = await this.access.forEstate(actor, request.estateId);
    if ((request.requestedBy ?? null) === null) {
      throw new ConflictException(
        "This request didn't need the owner's approval — it went straight to the factory.",
      );
    }
    const asker = await this.employees.findOne({
      where: { id: request.requestedBy! },
    });
    if (asker?.user_id === actor.userId) {
      throw new ForbiddenException("You can't approve your own request.");
    }
    const flow = await this.flowActor(actor, request.factoryId ?? undefined);
    const ref = formatRequestId(request.id, request.createdAt);
    const what = `${request.item} ${Number(request.quantityKg)} kg`;

    await this.requests.manager.transaction(async (em) => {
      const row = await em.getRepository(FertilizerRequestEntity).findOne({
        where: { id: request.id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!row) throw notFound(formattedId);
      const target = decision === 'approve' ? 'approved' : 'rejected';
      // the same tap again: nothing new, no second timeline row or audit entry
      if (row.ownerStatus === target) return;
      if (row.ownerStatus !== 'pending' || row.status !== 'Requested') {
        throw new ConflictException(
          row.ownerStatus === 'approved'
            ? 'You already approved this request — it is with the factory.'
            : row.ownerStatus === 'rejected'
              ? 'You already rejected this request.'
              : `This request is "${row.status}" — it can't be decided now.`,
        );
      }
      // #192 PR 2: an item the factory deactivated after the request can't be sent to it; the
      // owner can still reject. Read in the transaction, after the row lock.
      if (decision === 'approve' && row.factoryId !== null) {
        const listed = await findItemByName(
          em.getRepository(SupplyItemEntity),
          row.factoryId,
          row.item,
        );
        if (listed && !listed.active) {
          throw new ConflictException(
            deactivatedAfterRequestMessage(listed.name, 'owner'),
          );
        }
      }
      row.ownerStatus = target;
      let chosen: string | null = null;
      const methodBefore = row.paymentMethod;
      if (decision === 'approve') {
        if (paymentMethod && paymentMethod !== row.paymentMethod) {
          chosen = `${PAYMENT_METHOD_LABEL[row.paymentMethod]} → ${PAYMENT_METHOD_LABEL[paymentMethod]}`;
          row.paymentMethod = paymentMethod;
        }
        row.updatedAt = now;
        await em.getRepository(FertilizerRequestEntity).save(row);
        await logEvent(em, row.id, flow, now, {
          action: 'Approved by the owner — sent to the factory',
          note: `Payment: ${PAYMENT_METHOD_LABEL[row.paymentMethod]}${chosen ? ' (chosen by the owner)' : ''}`,
        });
      } else {
        row.decisionReason = reason!;
        row.decidedBy = flow.name;
        row.decidedOn = now;
        await moveTo(em, row, 'Rejected', flow, now, {
          action: 'Rejected by the owner',
          note: reason,
        });
      }
      await this.audit.recordOrThrow(
        { name: flow.name, role: actor.role, sub: actor.userId },
        {
          action:
            decision === 'approve'
              ? "Approved the estate manager's fertilizer request"
              : "Rejected the estate manager's fertilizer request",
          module: 'Fertilizer',
          record: ref,
          details: `${estate.name} — ${what}${decision === 'approve' ? ` · ${PAYMENT_METHOD_LABEL[row.paymentMethod]}${chosen ? ' (chosen by the owner)' : ''}` : ''}`,
          ...(decision === 'reject' ? { reason } : {}),
          ...(chosen
            ? {
                before: { paymentMethod: methodBefore },
                after: { paymentMethod: row.paymentMethod },
              }
            : {}),
          // approved, it is now the factory's request; rejected, it never reached the factory
          ...(decision === 'approve' && row.factoryId !== null
            ? {
                factoryId: row.factoryId,
                recordHref: `/fertilizer/requests/${ref}`,
              }
            : {}),
        },
        em,
      );
      await this.notify(em, asker?.user_id ?? null, {
        type: 'fertilizer_update',
        title:
          decision === 'approve'
            ? 'Owner approved your fertilizer request'
            : 'Owner rejected your fertilizer request',
        body:
          decision === 'approve'
            ? `${flow.name} approved ${what} for ${estate.name}. It has gone to the factory.`
            : `${flow.name} rejected ${what} for ${estate.name}: ${reason}`,
        estateId: estate.id,
        dedupeKey: `fert-owner-${target}:${row.id}`,
        now,
      });
    });
    return this.view(actor, await this.load(request.id), now);
  }

  /* ── Reading ────────────────────────────────────────────────────── */

  /** The caller's estates' requests, newest first; `waiting` keeps only those waiting for the owner. */
  async list(
    actor: EstateActor,
    filter: { estateId?: number; waiting?: boolean } = {},
    now: Date = new Date(),
  ): Promise<OwnerRequestView[]> {
    const ids = await this.estateIds(actor, filter.estateId);
    const rows: FertilizerRequestEntity[] = [];
    for (const estateId of ids) {
      rows.push(...(await this.requests.find({ where: { estateId } })));
    }
    const out: OwnerRequestView[] = [];
    for (const r of rows
      .filter((r) => !filter.waiting || waitingForOwner(r))
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime() ||
          b.id - a.id,
      )) {
      out.push(await this.view(actor, r, now));
    }
    return out;
  }

  /** One request of the caller's estates; anyone else's is 404. */
  async detail(
    actor: EstateActor,
    formattedId: string,
    now: Date = new Date(),
  ): Promise<OwnerRequestView> {
    return this.view(actor, await this.loadFor(actor, formattedId), now);
  }

  /** What the owner owes for fertilizer, per estate, and each charge behind it. Owners only. */
  async listCharges(
    actor: EstateActor,
    estateId?: number,
  ): Promise<OwnerChargesView> {
    if (actor.role !== 'Estate Owner') {
      throw new ForbiddenException('Only the estate owner can see this.');
    }
    const out: OwnerChargesView = { estates: [], outstandingRs: 0 };
    for (const id of await this.estateIds(actor, estateId)) {
      const estate = await this.estates.findOne({ where: { id } });
      if (!estate) continue;
      const [charges, payments, requests] = await Promise.all([
        this.charges.find({ where: { estateId: id } }),
        this.payments.find({ where: { estateId: id } }),
        this.requests.find({ where: { estateId: id } }),
      ]);
      const balance = fertilizerOutstanding(charges, payments);
      const requestById = new Map(requests.map((r) => [r.id, r]));
      const rows = [...charges]
        .sort(
          (a, b) =>
            new Date(b.calculatedAt).getTime() -
              new Date(a.calculatedAt).getTime() || b.id - a.id,
        )
        .map((c): OwnerCharge => {
          const r =
            c.fertilizerRequestId === null
              ? undefined
              : requestById.get(c.fertilizerRequestId);
          const mine = charges.filter(
            (x) => x.fertilizerRequestId === c.fertilizerRequestId,
          );
          const method = c.paymentMethod ?? r?.paymentMethod ?? 'deduct';
          return {
            id: formatChargeId(c.id),
            requestId: r ? formatRequestId(r.id, r.createdAt) : null,
            item: r?.item ?? null,
            quantityKg: Number(c.quantityKg),
            ratePerKg: Number(c.ratePerKg),
            totalRs: Number(c.totalCharge),
            paymentMethod: PAYMENT_METHOD_LABEL[method],
            status: paymentStatus(method, {
              amountOwedRs: mine.reduce((s, x) => s + Number(x.totalCharge), 0),
              recoveredRs: mine
                .filter((x) => x.settlementId)
                .reduce((s, x) => s + Number(x.totalCharge), 0),
              paidRs: payments
                .filter(
                  (p) =>
                    c.fertilizerRequestId !== null &&
                    p.requestId === c.fertilizerRequestId,
                )
                .reduce((s, p) => s + Number(p.amount), 0),
            }),
            chargedOn: new Date(c.calculatedAt).toISOString(),
          };
        });
      out.estates.push({
        estateId: formatEstateId(estate.id),
        estateName: estate.name,
        ...balance,
        charges: rows,
      });
    }
    out.outstandingRs = round2(
      out.estates.reduce((s, e) => s + e.outstandingRs, 0),
    );
    return out;
  }

  /* ── internals ──────────────────────────────────────────────────── */

  /** The estates the caller may read: the owner's (or one of them), the manager's own. */
  private async estateIds(
    actor: EstateActor,
    estateId?: number,
  ): Promise<number[]> {
    if (estateId !== undefined) {
      await this.access.forEstate(actor, estateId);
      return [estateId];
    }
    if (actor.role === 'Estate Owner') {
      return this.access.ownedEstateIds(actor.userId);
    }
    const manager = await this.access.managerOf(actor.userId);
    if (!manager || manager.estate_id === null) {
      throw new ForbiddenException("You aren't assigned to an estate.");
    }
    return [manager.estate_id];
  }

  private async load(id: number): Promise<FertilizerRequestEntity> {
    const r = await this.requests.findOne({ where: { id } });
    if (!r) throw notFound(id);
    return r;
  }

  /** The request, only if it is on one of the caller's estates; otherwise 404 like a missing one. */
  private async loadFor(
    actor: EstateActor,
    formattedId: string,
  ): Promise<FertilizerRequestEntity> {
    const id = /^\d+$/.test(formattedId)
      ? Number(formattedId)
      : parseRequestId(formattedId);
    const request = Number.isSafeInteger(id)
      ? await this.requests.findOne({ where: { id } })
      : null;
    if (!request) throw notFound(formattedId);
    try {
      await this.access.forEstate(actor, request.estateId);
    } catch (err) {
      if (err instanceof NotFoundException) throw notFound(formattedId);
      throw err;
    }
    return request;
  }

  private async flowActor(
    actor: EstateActor,
    factoryId?: number,
  ): Promise<FlowActor> {
    const name =
      (await this.access.names([actor.userId])).get(actor.userId) ?? actor.role;
    return { name, role: actor.role, sub: actor.userId, factoryId };
  }

  private async view(
    actor: EstateActor,
    r: FertilizerRequestEntity,
    now: Date,
  ): Promise<OwnerRequestView> {
    const [estate, events, deliveries, charges, complaints] = await Promise.all(
      [
        this.estates.findOne({ where: { id: r.estateId } }),
        this.events.find({ where: { requestId: r.id } }),
        this.deliveries.find({ where: { requestId: r.id } }),
        this.charges.find({ where: { fertilizerRequestId: r.id } }),
        this.requests.manager.getRepository(ComplaintEntity).find({
          where: { fertilizerRequestId: r.id, type: 'fertilizer_quality' },
        }),
      ],
    );
    const complaint =
      [...complaints].sort(
        (a, b) =>
          Number(UNRESOLVED.includes(b.status)) -
            Number(UNRESOLVED.includes(a.status)) ||
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime() ||
          b.id - a.id,
      )[0] ?? null;
    const deadline = fertilizerDeadline(deliveries);
    const open = deliveries
      .filter((d) => d.outcome === null && d.cancelledAt === null)
      .sort((a, b) => b.attemptNo - a.attemptNo)[0];
    const waiting = waitingForOwner(r);
    const approvedFree = isNoChargeRate(r.ratePerKg);
    const rate =
      r.ratePerKg === null || approvedFree ? null : Number(r.ratePerKg);
    const listed =
      r.factoryId === null || r.factoryId === undefined
        ? undefined
        : (await this.currentPrices(localDate(now), r.factoryId)).find(
            (p) => itemKey(p.item) === itemKey(r.item),
          );
    const kind: SupplyItemKind =
      listed?.kind ??
      kindOf(
        r.factoryId === null || r.factoryId === undefined
          ? []
          : await this.requests.manager
              .getRepository(SupplyItemEntity)
              .find({ where: { factoryId: r.factoryId } }),
        r.factoryId,
        r.item,
      );
    // before approval: free when the item is a beneficiary item with no price today
    const noCharge =
      approvedFree || (r.ratePerKg === null && listed?.noCharge === true);
    const priceNow =
      r.ratePerKg === null && !noCharge ? (listed?.ratePerKg ?? null) : null;
    const kg =
      r.approvedQtyKg === null ? Number(r.quantityKg) : Number(r.approvedQtyKg);
    const perKg = noCharge ? 0 : (rate ?? priceNow);
    return {
      id: formatRequestId(r.id, r.createdAt),
      orderRef: r.orderRef,
      estateId: formatEstateId(r.estateId),
      estateName: estate?.name ?? '',
      item: r.item,
      quantityKg: Number(r.quantityKg),
      approvedQtyKg: r.approvedQtyKg === null ? null : Number(r.approvedQtyKg),
      deliveredQtyKg: Number(r.deliveredQtyKg),
      status: r.status,
      kind,
      noCharge,
      stage: waiting
        ? 'Waiting for the owner'
        : rejectedByOwner(r)
          ? 'Rejected by the owner'
          : r.status,
      askedBy:
        (r.requestedBy ?? null) !== null
          ? 'Estate manager'
          : r.origin === 'mobile'
            ? 'Estate owner'
            : 'Factory',
      ownerApproval:
        (r.requestedBy ?? null) === null
          ? null
          : (r.ownerStatus as 'pending' | 'approved' | 'rejected'),
      canDecide: waiting && actor.role === 'Estate Owner',
      paymentMethod: PAYMENT_METHOD_LABEL[r.paymentMethod],
      paymentMethodCode: r.paymentMethod,
      paymentMethodLock: paymentMethodLockReason(r, charges.length),
      ratePerKg: rate,
      priceNowPerKg: priceNow,
      estimatedRs:
        perKg === null || r.status === 'Rejected' || r.status === 'Cancelled'
          ? null
          : round2(kg * perKg),
      reason: r.decisionReason,
      deliveryDate: open?.scheduledDate ?? null,
      requestedAt: new Date(r.createdAt).toISOString(),
      timeline: [...events]
        .sort(
          (a, b) =>
            new Date(a.at).getTime() - new Date(b.at).getTime() || a.id - b.id,
        )
        .map((e) => ({
          at: new Date(e.at).toISOString(),
          action: e.action,
          // staff names stay inside the factory
          by: STAFF_ROLES.has(e.actorRole)
            ? 'Factory'
            : e.actorRole === 'System'
              ? 'System'
              : e.actorRole === 'Estate Owner' ||
                  e.actorRole === 'Estate Manager'
                ? e.actor
                : 'Collection agent',
        })),
      complaint: complaint
        ? { id: complaintCode(complaint.id), status: complaint.status }
        : null,
      complaintDeadline: deadline ? deadline.toISOString() : null,
      canComplain:
        actor.role === 'Estate Owner' &&
        fertilizerClosed(deliveries, now) === null &&
        !(complaint && UNRESOLVED.includes(complaint.status)),
    };
  }

  /** One row in the other side's app inbox (`GET /mobile/notifications`), in the transaction. */
  private async notify(
    em: EntityManager,
    userId: number | null,
    n: {
      type: NotificationType;
      title: string;
      body: string;
      estateId: number;
      dedupeKey: string;
      now: Date;
    },
  ): Promise<void> {
    if (userId === null) return;
    const repo = em.getRepository(NotificationEntity);
    if (await repo.findOne({ where: { dedupeKey: n.dedupeKey } })) return;
    await repo.save(
      repo.create({
        userId,
        type: n.type,
        title: n.title.slice(0, 150),
        body: n.body,
        isRead: false,
        referenceId: n.estateId,
        referenceType: 'estate',
        dedupeKey: n.dedupeKey.slice(0, 80),
        createdAt: n.now,
      }),
    );
  }
}
