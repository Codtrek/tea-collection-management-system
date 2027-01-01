import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { EntityManager } from 'typeorm';
import { Repository } from 'typeorm';
import { actorFactoryId } from '../auth/session-check';
import { loadOwnedForUpdate } from '../common/factory-scope.helpers';
import { type AuditRecordInput, AuditService } from '../audit/audit.service';
import { DispatchAccessService } from '../dispatch/dispatch-access.service';
import { localDate } from '../dispatch/dispatch-map';
import { NotificationEntity } from '../dispatch/notification.entity';
import { EstateEntity } from '../estates/estate.entity';
import { EstateOwnerEntity } from '../estates/estate-owner.entity';
import { EstateMembershipEntity } from '../estates/estate-membership.entity';
import { parseEstateId } from '../estates/estate-map';
import { fertilizerOutstanding } from './fertilizer-balance';
import { FertilizerChargeEntity } from './fertilizer-charge.entity';
import { FertilizerDeliveryEntity } from './fertilizer-delivery.entity';
import { CANCELLABLE, paymentMethodLockReason } from './fertilizer-flow';
import { FertilizerItemPriceEntity } from './fertilizer-item-price.entity';
import { type FlowActor, logEvent, moveTo } from './fertilizer-journal';
import {
  formatOrderRef,
  formatRequestId,
  PAYMENT_METHOD_LABEL,
  type DbRequestOrigin,
  type NotificationKind,
  type PaymentMethod,
  type PublicRequestDetail,
} from './fertilizer-map';
import { FertilizerNotificationEntity } from './fertilizer-notification.entity';
import {
  enqueueNotice,
  type NoticePayload,
} from './fertilizer-notification.service';
import { FertilizerPaymentEntity } from './fertilizer-payment.entity';
import { FertilizerRequestEntity } from './fertilizer-request.entity';
import { FertilizerSettingsService } from './fertilizer-settings.service';
import {
  FertilizerStockLedger,
  round2,
} from './fertilizer-stock-ledger.service';
import { FertilizerViewService } from './fertilizer-view.service';
import { pickPrice } from './item-price-rules';
import { SupplyItemEntity } from './supply-item.entity';
import {
  kindOf,
  NO_CHARGE_RATE,
  resolveOrderLines,
  findItemByName,
  deactivatedAfterRequestMessage,
  type SupplyItemKind,
} from './supply-item-rules';

export interface CreateRequestsInput {
  /** 'EST-0001' or the numeric id */
  estateId: string | number;
  items: { item: string; quantityKg: number }[];
  paymentMethod: PaymentMethod;
  reason?: string;
}

const requireText = (v: string | undefined, what: string): string => {
  const t = (v ?? '').trim();
  if (!t) throw new BadRequestException(`${what} is required.`);
  return t;
};

/**
 * Fertilizer-Delivery-Addendum §4 — the request side: create (officer now, the owner app
 * later via the same method), the Officer's decision with FEFO commitment, the Manager's
 * second sign-off above the limit, cancel, payment method, cash/bank payments, prices.
 * Permissions are data-driven (`role_permissions`), never role names.
 */
const ALREADY_DECIDED = (status: string) =>
  `This request is "${status}" — it has already been decided.`;
const NOT_WAITING = (status: string) =>
  `This request is "${status}" — it isn't waiting for a manager.`;

@Injectable()
export class FertilizerRequestService {
  constructor(
    @InjectRepository(FertilizerRequestEntity)
    private readonly requests: Repository<FertilizerRequestEntity>,
    @InjectRepository(EstateEntity)
    private readonly estates: Repository<EstateEntity>,
    @InjectRepository(FertilizerItemPriceEntity)
    private readonly prices: Repository<FertilizerItemPriceEntity>,
    @InjectRepository(FertilizerChargeEntity)
    private readonly charges: Repository<FertilizerChargeEntity>,
    @InjectRepository(FertilizerPaymentEntity)
    private readonly payments: Repository<FertilizerPaymentEntity>,
    @InjectRepository(EstateMembershipEntity)
    private readonly memberships: Repository<EstateMembershipEntity>,
    private readonly ledger: FertilizerStockLedger,
    private readonly settings: FertilizerSettingsService,
    private readonly access: DispatchAccessService,
    private readonly audit: AuditService,
    private readonly view: FertilizerViewService,
  ) {}

  /* ── Create ─────────────────────────────────────────────────────── */

  /**
   * One order → one request per item, sharing an `orderRef`. `origin: 'web'` is an officer
   * logging a phoned-in order (FERT-07, needs `fertilizer: edit`); `'mobile'` is reserved for
   * the owner app, which will call this same method once owner sign-in exists.
   */
  async createRequests(
    input: CreateRequestsInput,
    origin: DbRequestOrigin,
    actor: FlowActor,
    now: Date = new Date(),
  ): Promise<{ orderRef: string; requests: PublicRequestDetail[] }> {
    if (origin === 'web') {
      await this.access.require(
        actor,
        'edit',
        'log a fertilizer request',
        'fertilizer',
      );
    }
    const estateId =
      typeof input.estateId === 'number'
        ? input.estateId
        : /^\d+$/.test(input.estateId)
          ? Number(input.estateId)
          : parseEstateId(input.estateId);
    const factoryId = actorFactoryId(actor);
    const estate = Number.isInteger(estateId)
      ? await this.estates.findOne({ where: { id: estateId } })
      : null;
    // Only an estate that supplies this factory: any other is 404, like a missing one.
    const supplier =
      estate &&
      (await this.memberships.findOne({
        where: { estateId: estate.id, factoryId, status: 'approved' },
      }));
    if (!estate || !supplier) {
      throw new NotFoundException(`No estate "${input.estateId}".`);
    }
    if (estate.status !== 'active') {
      throw new BadRequestException(`${estate.name} is not active.`);
    }
    if (estate.routeId === null) {
      throw new BadRequestException(
        `${estate.name} has no route yet — fertilizer is delivered on the estate's route.`,
      );
    }
    if (input.items.length === 0) {
      throw new BadRequestException('Add at least one item.');
    }
    // #192 PR 2: active items of this factory only; checked again inside writeOrder
    const resolved = await resolveOrderLines(
      this.requests.manager.getRepository(SupplyItemEntity),
      factoryId,
      input.items,
    );
    if ('problem' in resolved) throw new BadRequestException(resolved.problem);

    const ids = await this.requests.manager.transaction((em) =>
      writeOrder(em, {
        estate,
        factoryId,
        items: input.items,
        paymentMethod: input.paymentMethod,
        reason: input.reason,
        origin,
        actor,
        now,
        requestedBy: null,
        ownerStatus: null,
        action:
          origin === 'web'
            ? 'Logged on the owner’s behalf'
            : 'Requested by the owner',
      }),
    );

    await this.audit.record(actor as never, {
      action: 'Logged fertilizer order',
      module: 'Fertilizer',
      record: ids.orderRef,
      recordHref: '/fertilizer/requests',
      details: `${estate.name} — ${resolved.lines.map((i) => `${i.item} ${i.quantityKg} kg`).join(', ')}`,
    });
    const requests: PublicRequestDetail[] = [];
    for (const id of ids.ids) requests.push(await this.view.detail(id));
    return { orderRef: ids.orderRef, requests };
  }

  /* ── Officer decision (FERT-06) ─────────────────────────────────── */

  /**
   * Approve fully, approve partially (reason required, shown to the owner) or reject (reason
   * required). Approval snapshots today's price and commits stock FEFO inside a transaction
   * that locks the item's batches. Above `managerApprovalAboveKg` (approved kg) the request
   * waits for a Factory Manager — the stock is already committed.
   */
  async decide(
    formattedId: string,
    input: {
      decision: 'approve' | 'reject';
      approvedQtyKg?: number;
      reason?: string;
    },
    actor: FlowActor,
    now: Date = new Date(),
  ): Promise<PublicRequestDetail> {
    await this.access.require(
      actor,
      'approve',
      'decide a fertilizer request',
      'fertilizerApproval',
    );
    const factoryId = actorFactoryId(actor);
    const request = await this.view.findOwned(formattedId, factoryId);
    if (request.status !== 'Requested') {
      throw new ConflictException(ALREADY_DECIDED(request.status));
    }
    const requested = Number(request.quantityKg);

    if (input.decision === 'reject') {
      const reason = requireText(input.reason, 'A reason for the rejection');
      await this.requests.manager.transaction(async (em) => {
        await this.lockStatus(
          em,
          request,
          'Requested',
          ALREADY_DECIDED,
          factoryId,
        );
        request.decisionReason = reason;
        request.decidedBy = actor.name;
        request.decidedOn = now;
        await moveTo(em, request, 'Rejected', actor, now, {
          action: 'Rejected',
          note: reason,
        });
        await this.notify(em, request, 'rejected', now, {
          requestedKg: requested,
          reason,
        });
        await this.auditDecision(
          actor,
          request,
          'Rejected fertilizer request',
          reason,
          em,
        );
      });
      return this.view.detail(request.id);
    }

    const qty = round2(input.approvedQtyKg ?? requested);
    if (qty <= 0 || qty > requested) {
      throw new BadRequestException(
        `Approve between 0 and the ${requested} kg requested.`,
      );
    }
    const partial = qty < requested;
    const reason = partial
      ? requireText(input.reason, 'A reason for the partial approval')
      : input.reason?.trim() || null;
    const price = await this.currentPrice(
      request.item,
      localDate(now),
      request.factoryId ?? actor.factoryId,
    );
    // #192 PR 2: a beneficiary item with no price in force is given free ("No charge": rate 0, no
    // price version, so delivery writes no charge). Fertilizer always needs a price.
    const noCharge =
      !price &&
      (await this.itemKind(request.item, request.factoryId)) === 'Beneficiary';
    if (!price && !noCharge) {
      throw new ConflictException(
        `No price is set for ${request.item}. An Administrator must set one before it can be approved.`,
      );
    }
    const { managerApprovalAboveKg } = await this.settings.get(
      request.factoryId ?? actor.factoryId,
    );

    // Locks in the fixed order (common/money-locks): the request row, then (in allocate) the
    // item's batches. The status is checked again on the locked row, so two people deciding at
    // the same moment can't both commit stock; the audit row is the last write and a failure
    // cancels the decision.
    await this.requests.manager.transaction(async (em) => {
      await this.lockStatus(
        em,
        request,
        'Requested',
        ALREADY_DECIDED,
        factoryId,
      );
      // #192 PR 2: an item deactivated after the request can't be approved (reject still works).
      // Read here, in the transaction after the row lock, so a deactivation made while the page
      // was open is caught. A name not on the list (older than the list) is approved as before.
      const listed = await findItemByName(
        em.getRepository(SupplyItemEntity),
        factoryId,
        request.item,
      );
      if (listed && !listed.active) {
        throw new ConflictException(
          deactivatedAfterRequestMessage(listed.name, 'factory'),
        );
      }
      await this.ledger.allocate(em, request, qty, now);
      request.approvedQtyKg = String(qty);
      request.ratePerKg = price ? price.ratePerKg : NO_CHARGE_RATE;
      request.priceId = price ? price.id : null;
      request.decisionReason = reason;
      request.decidedBy = actor.name;
      request.decidedOn = now;
      const committedNote = `${qty} kg committed (FEFO) ${price ? `at Rs. ${Number(price.ratePerKg)}/kg` : '· No charge'}${reason ? ` · ${reason}` : ''}`;
      const audited = `${qty} of ${requested} kg${reason ? ` — ${reason}` : ''}`;
      if (qty > managerApprovalAboveKg) {
        await moveTo(em, request, 'Awaiting manager approval', actor, now, {
          action: 'Approved — waiting for a Factory Manager',
          note: `${committedNote} · over the ${managerApprovalAboveKg} kg limit, so a Factory Manager must also approve`,
        });
        await this.auditDecision(
          actor,
          request,
          partial
            ? 'Partially approved fertilizer request'
            : 'Approved fertilizer request',
          audited,
          em,
        );
        return;
      }
      await moveTo(
        em,
        request,
        partial ? 'Partially approved' : 'Approved',
        actor,
        now,
        {
          action: partial ? 'Partially approved' : 'Approved',
          note: committedNote,
        },
      );
      await this.notify(
        em,
        request,
        partial ? 'partially_approved' : 'approved',
        now,
        {
          requestedKg: requested,
          approvedKg: qty,
          reason,
        },
      );
      await this.auditDecision(
        actor,
        request,
        partial
          ? 'Partially approved fertilizer request'
          : 'Approved fertilizer request',
        audited,
        em,
      );
    });
    return this.view.detail(request.id);
  }

  /** The Factory Manager's sign-off on an approval above the limit. Rejecting releases the stock. */
  async managerDecide(
    formattedId: string,
    input: { decision: 'approve' | 'reject'; reason?: string },
    actor: FlowActor,
    now: Date = new Date(),
  ): Promise<PublicRequestDetail> {
    await this.access.require(
      actor,
      'approve',
      'give the manager approval for fertilizer',
      'fertilizerManagerApproval',
    );
    // another factory's request is 404; the locked re-read below carries the factory again
    const factoryId = actorFactoryId(actor);
    const request = await this.view.findOwned(formattedId, factoryId);
    if (request.status !== 'Awaiting manager approval') {
      throw new ConflictException(NOT_WAITING(request.status));
    }
    const requested = Number(request.quantityKg);
    const approved = Number(request.approvedQtyKg ?? requested);

    if (input.decision === 'reject') {
      const reason = requireText(input.reason, 'A reason for the rejection');
      await this.requests.manager.transaction(async (em) => {
        // the request row, then (in release) its batches; the status again on the locked row
        await this.lockStatus(
          em,
          request,
          'Awaiting manager approval',
          NOT_WAITING,
          factoryId,
        );
        const released = await this.ledger.release(em, request.id, now);
        request.decisionReason = reason;
        request.managerDecidedBy = actor.name;
        request.managerDecidedOn = now;
        await moveTo(em, request, 'Rejected', actor, now, {
          action: 'Rejected by the Factory Manager',
          note: `${reason} · ${released} kg released back to stock`,
        });
        await this.notify(em, request, 'rejected', now, {
          requestedKg: requested,
          reason,
        });
        await this.auditDecision(
          actor,
          request,
          'Manager rejected fertilizer request',
          reason,
          em,
        );
      });
      return this.view.detail(request.id);
    }

    const partial = approved < requested;
    await this.requests.manager.transaction(async (em) => {
      await this.lockStatus(
        em,
        request,
        'Awaiting manager approval',
        NOT_WAITING,
        factoryId,
      );
      request.managerDecidedBy = actor.name;
      request.managerDecidedOn = now;
      await moveTo(
        em,
        request,
        partial ? 'Partially approved' : 'Approved',
        actor,
        now,
        {
          action: 'Approved by the Factory Manager',
          note: input.reason?.trim() || null,
        },
      );
      await this.notify(
        em,
        request,
        partial ? 'partially_approved' : 'approved',
        now,
        {
          requestedKg: requested,
          approvedKg: approved,
          reason: request.decisionReason,
        },
      );
      await this.auditDecision(
        actor,
        request,
        'Manager approved fertilizer request',
        `${approved} kg`,
        em,
      );
    });
    return this.view.detail(request.id);
  }

  /* ── Cancel ─────────────────────────────────────────────────────── */

  /** Cancel anything not yet with an agent: committed stock goes back to Available, the owner is told. */
  async cancel(
    formattedId: string,
    reasonText: string,
    actor: FlowActor,
    now: Date = new Date(),
  ): Promise<PublicRequestDetail> {
    await this.access.require(
      actor,
      'edit',
      'cancel a fertilizer request',
      'fertilizer',
    );
    const reason = requireText(reasonText, 'A reason');
    const request = await this.view.findOwned(
      formattedId,
      actorFactoryId(actor),
    );
    if (!CANCELLABLE.includes(request.status)) {
      throw new ConflictException(
        request.status === 'Picked up' || request.status === 'Out for delivery'
          ? 'The agent has this fertilizer. Record the delivery or the failure, then check it back in.'
          : `A request that is "${request.status}" can't be cancelled.`,
      );
    }
    await this.requests.manager.transaction(async (em) => {
      const released = await this.ledger.release(em, request.id, now);
      await this.cancelOpenAttempt(em, request.id, now);
      await moveTo(em, request, 'Cancelled', actor, now, {
        action: 'Cancelled',
        note: `${reason}${released > 0 ? ` · ${released} kg released back to stock` : ''}`,
      });
      await this.notify(em, request, 'cancelled', now, { reason });
    });
    await this.auditDecision(
      actor,
      request,
      'Cancelled fertilizer request',
      reason,
    );
    return this.view.detail(request.id);
  }

  /* ── Payment ────────────────────────────────────────────────────── */

  /** The owner's choice may change until the request is delivered. */
  async setPaymentMethod(
    formattedId: string,
    method: PaymentMethod,
    actor: FlowActor,
    now: Date = new Date(),
  ): Promise<PublicRequestDetail> {
    await this.access.require(
      actor,
      'edit',
      'change the payment method',
      'fertilizer',
    );
    const factoryId = actorFactoryId(actor);
    const request = await this.view.findOwned(formattedId, factoryId);
    const chargesOf = (em: EntityManager) =>
      em
        .getRepository(FertilizerChargeEntity)
        .find({ where: { fertilizerRequestId: request.id } });
    const early = paymentMethodLockReason(
      request,
      (await chargesOf(this.requests.manager)).length,
    );
    if (early) throw new ConflictException(early);
    if (request.paymentMethod === method) return this.view.detail(request.id);
    await this.requests.manager.transaction(async (em) => {
      // the factory check and the row lock in one statement — the same lock the handover takes,
      // so a change and a pickup at the same moment run one after the other
      const locked = await loadOwnedForUpdate(
        em,
        FertilizerRequestEntity,
        request.id,
        factoryId,
        'This fertilizer request no longer exists.',
      );
      const reason = paymentMethodLockReason(
        locked,
        (await chargesOf(em)).length,
      );
      if (reason) throw new ConflictException(reason);
      const before = locked.paymentMethod;
      if (before === method) return;
      const change = `${PAYMENT_METHOD_LABEL[before]} → ${PAYMENT_METHOD_LABEL[method]}`;
      locked.paymentMethod = method;
      locked.updatedAt = now;
      await em.getRepository(FertilizerRequestEntity).save(locked);
      await logEvent(em, locked.id, actor, now, {
        action: 'Payment method changed',
        note: change,
      });
      const ref = formatRequestId(locked.id, locked.createdAt);
      await this.audit.recordOrThrow(
        actor as never,
        {
          action: 'Changed fertilizer payment method',
          module: 'Fertilizer',
          record: ref,
          recordHref: `/fertilizer/requests/${ref}`,
          details: change,
          before: { paymentMethod: before },
          after: { paymentMethod: method },
        },
        em,
      );
      // the owner chose it (decision 4), so the owner hears when the factory changes it
      const owner = await em
        .getRepository(EstateOwnerEntity)
        .findOne({ where: { id: locked.ownerId } });
      if (owner?.userId) {
        const notes = em.getRepository(NotificationEntity);
        await notes.save(
          notes.create({
            userId: owner.userId,
            type: 'fertilizer_update',
            title: 'Fertilizer payment method changed',
            body: `Payment method changed for ${ref} (${locked.item}): ${change}.`,
            isRead: false,
            referenceId: locked.estateId,
            referenceType: 'estate',
            dedupeKey: `fert-paymethod:${locked.id}:${now.getTime()}`,
            createdAt: now,
          }),
        );
      }
    });
    return this.view.detail(request.id);
  }

  /** An officer records cash / bank money received. Never more than what is outstanding. */
  async recordPayment(
    formattedId: string,
    input: {
      amount: number;
      paidOn: string;
      method: 'cash' | 'bank';
      reference?: string;
    },
    actor: FlowActor,
    now: Date = new Date(),
  ): Promise<PublicRequestDetail> {
    await this.access.require(
      actor,
      'edit',
      'record a fertilizer payment',
      'fertilizer',
    );
    const factoryId = actorFactoryId(actor);
    const request = await this.view.findOwned(formattedId, factoryId);
    const reference = input.reference?.trim() || null;
    if (input.method === 'bank' && !reference) {
      throw new BadRequestException(
        'A bank transfer needs its reference number.',
      );
    }
    if (input.paidOn > localDate(now)) {
      throw new BadRequestException('The payment date can’t be in the future.');
    }
    const amount = round2(input.amount);
    // The request row is locked with the caller's factory (404 for another factory's), then the
    // outstanding amount is worked out from the charges and payments read under that lock, so
    // two payments at the same moment can't together pay more than is owed.
    await this.requests.manager.transaction(async (em) => {
      await loadOwnedForUpdate(
        em,
        FertilizerRequestEntity,
        request.id,
        factoryId,
        'This fertilizer request no longer exists.',
      );
      const [charges, payments] = await Promise.all([
        em
          .getRepository(FertilizerChargeEntity)
          .find({ where: { fertilizerRequestId: request.id } }),
        em
          .getRepository(FertilizerPaymentEntity)
          .find({ where: { requestId: request.id } }),
      ]);
      const { outstandingRs } = fertilizerOutstanding(charges, payments);
      if (outstandingRs <= 0) {
        throw new ConflictException('Nothing is outstanding on this request.');
      }
      if (amount > outstandingRs) {
        throw new ConflictException(
          `Only Rs. ${outstandingRs} is outstanding.`,
        );
      }
      const repo = em.getRepository(FertilizerPaymentEntity);
      await repo.save(
        repo.create({
          factoryId,
          requestId: request.id,
          estateId: request.estateId,
          amount: String(amount),
          paidOn: input.paidOn,
          method: input.method,
          reference,
          recordedBy: actor.name,
        }),
      );
      await logEvent(em, request.id, actor, now, {
        action: 'Payment recorded',
        note: `Rs. ${amount} by ${PAYMENT_METHOD_LABEL[input.method]} on ${input.paidOn}${reference ? ` (ref ${reference})` : ''}`,
      });
    });
    await this.auditDecision(
      actor,
      request,
      'Recorded fertilizer payment',
      `Rs. ${amount} (${input.method})`,
    );
    return this.view.detail(request.id);
  }

  /* ── Prices: set in ItemPriceService (Item Prices tab); read here at approval ── */

  /**
   * The factory's price version in force on `date` (latest effective date ≤ date), or null. Never
   * another factory's price: with no factory there is no price.
   */
  async currentPrice(
    item: string,
    date: string,
    factoryId: number | null | undefined,
  ): Promise<FertilizerItemPriceEntity | null> {
    if (factoryId === null || factoryId === undefined) return null;
    return pickPrice(
      await this.prices.find({ where: { item, factoryId } }),
      date,
    );
  }

  /** The kind of the factory's item called `item` (#192); one not on the list counts as fertilizer. */
  async itemKind(
    item: string,
    factoryId: number | null | undefined,
  ): Promise<SupplyItemKind> {
    if (factoryId === null || factoryId === undefined) return 'Fertilizer';
    const items = await this.requests.manager
      .getRepository(SupplyItemEntity)
      .find({ where: { factoryId } });
    return kindOf(items, factoryId, item);
  }

  /* ── internals ──────────────────────────────────────────────────── */

  private async cancelOpenAttempt(
    em: EntityManager,
    requestId: number,
    now: Date,
  ): Promise<void> {
    const repo = em.getRepository(FertilizerDeliveryEntity);
    for (const d of await repo.find({ where: { requestId } })) {
      if (
        d.outcome === null &&
        d.cancelledAt === null &&
        d.pickupAgentId === null
      ) {
        d.cancelledAt = now;
        await repo.save(d);
      }
    }
  }

  private async notify(
    em: EntityManager,
    request: FertilizerRequestEntity,
    kind: NotificationKind,
    now: Date,
    extra: NoticePayload,
  ): Promise<void> {
    await enqueueNotice(em.getRepository(FertilizerNotificationEntity), {
      requestId: request.id,
      kind,
      dedupeKey: `${kind}:${request.id}`,
      now,
      payload: {
        requestRef: formatRequestId(request.id, request.createdAt),
        item: request.item,
        method: PAYMENT_METHOD_LABEL[request.paymentMethod],
        ...extra,
      },
    });
  }

  /**
   * With `em` (a money decision: Officer or Factory Manager approve / reject): written inside that
   * transaction, fail-closed, so a failure cancels the decision. Without: best-effort.
   */
  private async auditDecision(
    actor: FlowActor,
    request: FertilizerRequestEntity,
    action: string,
    details: string,
    em?: EntityManager,
  ): Promise<void> {
    const ref = formatRequestId(request.id, request.createdAt);
    const input: AuditRecordInput = {
      action,
      module: 'Fertilizer',
      record: ref,
      recordHref: `/fertilizer/requests/${ref}`,
      details,
    };
    if (em) await this.audit.recordOrThrow(actor as never, input, em);
    else await this.audit.record(actor as never, input);
  }

  /**
   * Inside a decision's transaction: lock the request row (FOR UPDATE) and check its status again,
   * so of two decisions at the same moment the second waits, then finds it already decided.
   */
  private async lockStatus(
    em: EntityManager,
    request: FertilizerRequestEntity,
    expected: FertilizerRequestEntity['status'],
    refusal: (status: string) => string,
    /** with it: the factory check is part of the locked read (another factory's row is 404) */
    factoryId?: number,
  ): Promise<void> {
    const locked = await em.getRepository(FertilizerRequestEntity).findOne({
      where:
        factoryId === undefined
          ? { id: request.id }
          : { id: request.id, factoryId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!locked) {
      throw new NotFoundException('This fertilizer request no longer exists.');
    }
    if (locked.status !== expected) {
      throw new ConflictException(refusal(locked.status));
    }
    request.status = locked.status;
  }
}

// moved to item-price-rules (the request views need it too); re-exported for existing imports
export { pickPrice } from './item-price-rules';

/** What one order needs: written by the portal (FERT-07) and by the estate app (#222). */
export interface WriteOrderInput {
  estate: EstateEntity;
  factoryId: number;
  items: { item: string; quantityKg: number }[];
  paymentMethod: PaymentMethod;
  reason?: string;
  origin: DbRequestOrigin;
  actor: FlowActor;
  now: Date;
  /** the estate manager who asked (`estate_employees.id`); null for the owner or the factory */
  requestedBy: number | null;
  /** the owner's step (#222): 'pending' waits for the owner, 'approved' goes to the factory; null = not used */
  ownerStatus: 'pending' | 'approved' | null;
  /** the first timeline row */
  action: string;
}

/**
 * One order → one request per item, sharing an `orderRef`, each with its first timeline row.
 * Runs inside the caller's transaction. Each line must name an active item of `o.factoryId`
 * (#192 PR 2); the request is saved under the item's exact name.
 */
export async function writeOrder(
  em: EntityManager,
  o: WriteOrderInput,
): Promise<{ orderRef: string; ids: number[] }> {
  const resolved = await resolveOrderLines(
    em.getRepository(SupplyItemEntity),
    o.factoryId,
    o.items,
    // the estate app's people can't open the Items page: plain words for them
    o.origin === 'mobile' ? 'owner' : 'factory',
  );
  if ('problem' in resolved) throw new BadRequestException(resolved.problem);
  const repo = em.getRepository(FertilizerRequestEntity);
  const saved: FertilizerRequestEntity[] = [];
  for (const line of resolved.lines) {
    const request = await repo.save(
      repo.create({
        requestedBy: o.requestedBy,
        estateId: o.estate.id,
        ownerId: o.estate.ownerId,
        item: line.item,
        quantityKg: String(round2(line.quantityKg)),
        justification: o.reason?.trim() || null,
        ...(o.ownerStatus ? { ownerStatus: o.ownerStatus } : {}),
        factoryId: o.factoryId,
        origin: o.origin,
        status: 'Requested',
        approvedQtyKg: null,
        dispatchedQtyKg: '0',
        decidedBy: null,
        decidedOn: null,
        orderRef: null,
        routeId: o.estate.routeId,
        paymentMethod: o.paymentMethod,
        decisionReason: null,
        ratePerKg: null,
        priceId: null,
        deliveredQtyKg: '0',
        cycleFailures: 0,
        managerDecidedBy: null,
        managerDecidedOn: null,
        createdAt: o.now,
        updatedAt: o.now,
      }),
    );
    saved.push(request);
  }
  const orderRef = formatOrderRef(saved[0].id);
  for (const r of saved) {
    r.orderRef = orderRef;
    await repo.save(r);
    await logEvent(em, r.id, o.actor, o.now, {
      action: o.action,
      to: 'Requested',
      note: `${r.item} ${Number(r.quantityKg)} kg · ${PAYMENT_METHOD_LABEL[o.paymentMethod]}${r.justification ? ` · ${r.justification}` : ''}`,
    });
  }
  return { orderRef, ids: saved.map((r) => r.id) };
}
