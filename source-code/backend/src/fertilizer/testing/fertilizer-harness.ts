import { ComplaintEntity } from '../../collections/complaint.entity';
import type { Repository } from 'typeorm';
import type { AuditService } from '../../audit/audit.service';
import { FakeRepo } from '../../collections/testing/fake-repo';
import type { RolePermissionEntity } from '../../admin/role-permission.entity';
import type { DevicePushTokenEntity } from '../../dispatch/device-push-token.entity';
import { DispatchAccessService } from '../../dispatch/dispatch-access.service';
import type { DispatchNotifier } from '../../dispatch/dispatch-notifier.service';
import { buildHarness } from '../../dispatch/testing/harness';
import { SerialTxManager } from '../../testing/tx-fakes';
import { FakeRepository } from '../../dispatch/testing/fake-repository';
import { NotificationEntity } from '../../dispatch/notification.entity';
import { EstateOwnerEntity } from '../../estates/estate-owner.entity';
import type { EstateEntity } from '../../estates/estate.entity';
import { EstateMembershipEntity } from '../../estates/estate-membership.entity';
import { FertilizerAllocationEntity } from '../fertilizer-allocation.entity';
import { FertilizerBatchEntity } from '../fertilizer-batch.entity';
import { FertilizerChargeEntity } from '../fertilizer-charge.entity';
import { FertilizerDeliveryEntity } from '../fertilizer-delivery.entity';
import { FertilizerDeliveryService } from '../fertilizer-delivery.service';
import { FertilizerItemPriceEntity } from '../fertilizer-item-price.entity';
import { FertilizerNotificationEntity } from '../fertilizer-notification.entity';
import { FertilizerPositionService } from '../fertilizer-position.service';
import { FertilizerNotificationService } from '../fertilizer-notification.service';
import { FertilizerPaymentEntity } from '../fertilizer-payment.entity';
import { FertilizerRequestEventEntity } from '../fertilizer-request-event.entity';
import { FertilizerRequestEntity } from '../fertilizer-request.entity';
import { FertilizerRequestService } from '../fertilizer-request.service';
import type {
  FertilizerSettings,
  FertilizerSettingsService,
} from '../fertilizer-settings.service';
import { FertilizerStockLedger } from '../fertilizer-stock-ledger.service';
import { FertilizerViewService } from '../fertilizer-view.service';
import { FertilizerService } from '../fertilizer.service';
import { ItemPriceService } from '../item-price.service';
import { StockMovementEntity } from '../stock-movement.entity';
import { SupplyItemEntity } from '../supply-item.entity';
import { SupplyItemService } from '../supply-item.service';

/** A FakeRepo whose reads hand out copies and whose `save` writes the copy back by id. */
class CopyingFakeRepo<T extends { id?: number }> extends FakeRepo<T> {
  find(opts?: { where?: Partial<T> }): Promise<T[]> {
    return super.find(opts).then((rows) => rows.map((r) => ({ ...r })));
  }

  findOne(opts: { where: Partial<T> }): Promise<T | null> {
    return super.findOne(opts).then((r) => (r ? { ...r } : null));
  }

  save<E extends T | T[]>(entity: E): Promise<E> {
    for (const item of (Array.isArray(entity) ? entity : [entity]) as T[]) {
      const i = this.rows.findIndex(
        (r) => item.id !== undefined && r.id === item.id,
      );
      if (i >= 0) {
        Object.assign(this.rows[i], item);
      } else {
        const copy = { ...item };
        void super.save(copy); // gives the copy its id, synchronously
        item.id = copy.id;
      }
    }
    return Promise.resolve(entity);
  }
}

/**
 * Stands in for FactoryStampSubscriber: a new request gets its route's factory. Every route in
 * the harness is factory 1's.
 */
class StampingRequestRepo extends CopyingFakeRepo<FertilizerRequestEntity> {
  save<E extends FertilizerRequestEntity | FertilizerRequestEntity[]>(
    entity: E,
  ): Promise<E> {
    const rows: FertilizerRequestEntity[] = Array.isArray(entity)
      ? entity
      : [entity];
    for (const r of rows) r.factoryId ??= 1;
    return super.save(entity);
  }
}

/** Friday 2026-10-09, 09:30 Sri Lanka — same clock as the dispatch harness. */
export const NOW = new Date('2026-10-09T04:00:00.000Z');
export const TODAY = '2026-10-09';
/** A Sri Lanka 09:30 on `date`. */
export const at = (date: string) => new Date(`${date}T04:00:00.000Z`);

export const officer = {
  name: 'S. Fernando',
  role: 'Officer',
  sub: 100,
  factoryId: 1,
};
export const manager = {
  name: 'R. Jayasuriya',
  role: 'Manager',
  sub: 101,
  factoryId: 1,
};
export const admin = {
  name: 'A. Bandara',
  role: 'Administrator',
  sub: 102,
  factoryId: 1,
};

/** The seeded data-driven defaults (Fertilizer-Delivery-Addendum §4). */
const MATRIX: [string, string, string][] = [
  ['Administrator', 'fertilizer', 'approve'],
  ['Officer', 'fertilizer', 'edit'],
  ['Manager', 'fertilizer', 'view'],
  ['Administrator', 'fertilizerApproval', 'view'],
  ['Officer', 'fertilizerApproval', 'approve'],
  ['Manager', 'fertilizerApproval', 'view'],
  ['Administrator', 'fertilizerManagerApproval', 'view'],
  ['Officer', 'fertilizerManagerApproval', 'view'],
  ['Manager', 'fertilizerManagerApproval', 'approve'],
  ['Administrator', 'administration', 'approve'],
  ['Officer', 'administration', 'none'],
  ['Manager', 'administration', 'none'],
  ['Administrator', 'itemPrices', 'approve'],
  ['Officer', 'itemPrices', 'view'],
  ['Manager', 'itemPrices', 'view'],
];

/**
 * The whole fertilizer flow over in-memory fakes, on top of the dispatch harness (routes 1–4
 * run daily, agents 1–5, the real route resolver / schedule / agent identity). Estate 1
 * (Green Valley) is on Route 1, owner user 501.
 */
export function buildFertilizerHarness(
  settings: Partial<FertilizerSettings> = {},
) {
  const d = buildHarness();
  // one transaction at a time, rolled back on a throw, like the row locks and a real DB
  const manager_ = new SerialTxManager();
  const repo = <T extends object>(entity: unknown) => {
    const r = new FakeRepo<T>();
    manager_.register(entity, r);
    return r;
  };
  // Requests are read as copies, like rows from a real table: two requests deciding the same row
  // each hold their own copy, so only a re-read under the row lock can see the other's decision.
  const requests = new StampingRequestRepo();
  manager_.register(FertilizerRequestEntity, requests);
  const deliveries = repo<FertilizerDeliveryEntity>(FertilizerDeliveryEntity);
  const allocations = repo<FertilizerAllocationEntity>(
    FertilizerAllocationEntity,
  );
  const batches = repo<FertilizerBatchEntity>(FertilizerBatchEntity);
  const movements = repo<StockMovementEntity>(StockMovementEntity);
  const charges = repo<FertilizerChargeEntity>(FertilizerChargeEntity);
  const payments = repo<FertilizerPaymentEntity>(FertilizerPaymentEntity);
  const events = repo<FertilizerRequestEventEntity>(
    FertilizerRequestEventEntity,
  );
  const notices = repo<FertilizerNotificationEntity>(
    FertilizerNotificationEntity,
  );
  const prices = repo<FertilizerItemPriceEntity>(FertilizerItemPriceEntity);
  // #192: the items a new batch or price must name (each factory has its own list)
  const supplyItems = repo<SupplyItemEntity>(SupplyItemEntity);
  for (const factoryId of [1, 2]) {
    for (const [name, kind, category] of [
      ['Urea Fertilizer', 'Fertilizer', null],
      ['Dolomite', 'Fertilizer', null],
      ['Rice', 'Beneficiary', 'Rice'],
    ] as const) {
      void supplyItems.save({
        factoryId,
        name,
        kind,
        category,
        description: null,
        unit: 'kg',
        active: true,
        createdBy: 'seed',
        createdAt: NOW,
        updatedAt: NOW,
      } as SupplyItemEntity);
    }
  }
  const owners = new FakeRepo<EstateOwnerEntity>();
  manager_.register(EstateOwnerEntity, owners);
  // the app inboxes (`GET /mobile/notifications`): owner notices written inside a transaction
  const inbox = repo<NotificationEntity>(NotificationEntity);
  // complaints on a delivered request (#208): the owner's request view shows the latest one
  const complaints = repo<ComplaintEntity>(ComplaintEntity);
  const tokens = new FakeRepository<DevicePushTokenEntity>(null);
  const perms = new FakeRepository<RolePermissionEntity>(null);
  // Both estates supply factory 1 (the harness's only factory).
  const memberships = new FakeRepository<EstateMembershipEntity>(null);
  memberships.seed(
    {
      estateId: 1,
      factoryId: 1,
      status: 'approved',
      routeId: 1,
    } as EstateMembershipEntity,
    {
      estateId: 2,
      factoryId: 1,
      status: 'approved',
      routeId: 2,
    } as EstateMembershipEntity,
  );
  // read inside a stock movement's transaction (an ad-hoc stock-out billed to an estate)
  manager_.register(EstateMembershipEntity, memberships);
  // each factory has its own matrix (M2); factory 2's is the same, so only its data differs
  for (const factoryId of [1, 2])
    MATRIX.forEach(([role, module, level]) =>
      perms.seed({ role, module, level, factoryId }),
    );

  d.estates.seed(
    {
      id: 1,
      ownerId: 1,
      name: 'Green Valley Estate',
      routeId: 1,
      routeName: 'Route 1',
      selfDelivery: false,
      status: 'active',
    } as EstateEntity,
    {
      id: 2,
      ownerId: 2,
      name: 'Hilltop Estate',
      routeId: 2,
      routeName: 'Route 2',
      selfDelivery: false,
      status: 'active',
    } as EstateEntity,
  );
  owners.seed(
    { id: 1, userId: 501, name: 'K. Perera' } as EstateOwnerEntity,
    { id: 2, userId: 502, name: 'M. Silva' } as EstateOwnerEntity,
  );
  prices.seed({
    item: 'Urea Fertilizer',
    ratePerKg: '90.00',
    pricePerUnit: '90.00',
    unit: 'kg',
    bagSizeKg: null,
    effectiveDate: '2026-01-01',
    setBy: 'seed',
    reason: 'Opening price',
    cancelledAt: null,
    cancelledBy: null,
    cancelReason: null,
    factoryId: 1,
  } as FertilizerItemPriceEntity);

  const cast = <T>(r: unknown) => r as Repository<T & object>;
  // Every audit entry goes through `write`. `record` is best-effort like AuditService.record (a
  // failure is swallowed); the money decisions use `recordOrThrow`, whose failure cancels them.
  const write = jest.fn().mockResolvedValue(undefined);
  const audit = {
    write,
    record: (...args: unknown[]) =>
      (write(...args) as Promise<void>).catch(() => undefined),
    recordOrThrow: write,
  };
  const settingsSvc = {
    get: jest.fn().mockResolvedValue({
      managerApprovalAboveKg: 500,
      maxDeliveryAttempts: 3,
      expiringSoonDays: 30,
      ...settings,
    }),
  } as unknown as FertilizerSettingsService;
  const access = new DispatchAccessService(cast<RolePermissionEntity>(perms));
  const ledger = new FertilizerStockLedger();
  const positions = new FertilizerPositionService(
    cast(batches),
    cast(requests),
    cast(allocations),
    settingsSvc,
  );
  const view = new FertilizerViewService(
    cast(requests),
    cast(deliveries),
    cast(allocations),
    cast(batches),
    cast(charges),
    cast(payments),
    cast(events),
    cast(notices),
    cast(d.estates),
    cast(d.routes),
    d.resolver,
    d.schedule,
    d.directory,
    settingsSvc,
    positions,
  );
  const requestService = new FertilizerRequestService(
    cast(requests),
    cast(d.estates),
    cast(prices),
    cast(charges),
    cast(payments),
    cast(memberships),
    ledger,
    settingsSvc,
    access,
    audit as unknown as AuditService,
    view,
  );
  const itemPrices = new ItemPriceService(
    cast(prices),
    cast(movements),
    cast(batches),
    access,
    audit as unknown as AuditService,
    cast(supplyItems),
  );
  const supplyItemService = new SupplyItemService(
    cast(supplyItems),
    cast(batches),
    cast(prices),
    cast(requests),
    access,
    audit as unknown as AuditService,
  );
  const delivery = new FertilizerDeliveryService(
    cast(requests),
    cast(deliveries),
    cast(d.estates),
    cast(d.routes),
    cast(d.dayStatus),
    ledger,
    d.schedule,
    d.resolver,
    d.directory,
    d.self,
    d.hooks,
    settingsSvc,
    access,
    audit as unknown as AuditService,
    requestService,
    view,
  );
  delivery.onModuleInit();
  const notifier = {
    deliverToUser: jest.fn().mockResolvedValue({ duplicate: false }),
  };
  const notificationService = new FertilizerNotificationService(
    cast(notices),
    cast(requests),
    cast(owners),
    cast(tokens),
    notifier as unknown as DispatchNotifier,
  );
  const stock = new FertilizerService(
    cast(batches),
    cast(movements),
    cast(requests),
    cast(charges),
    cast(allocations),
    cast(memberships),
    access,
    audit as unknown as AuditService,
    positions,
    cast(supplyItems),
  );

  let batchSeq = 0;
  const h = {
    ...d,
    requests,
    deliveries,
    allocations,
    batches,
    movements,
    charges,
    payments,
    events,
    notices,
    prices,
    supplyItems,
    supplyItemService,
    itemPrices,
    memberships,
    owners,
    inbox,
    complaints,
    tokens,
    audit,
    settingsSvc,
    ledger,
    positions,
    view,
    requestService,
    delivery,
    notifier,
    notificationService,
    stock,

    batch(o: {
      item?: string;
      qty: number;
      expiry: string;
      lot?: string;
      category?: 'Fertilizer' | 'Beneficiary';
    }) {
      const row = {
        item: o.item ?? 'Urea Fertilizer',
        category: o.category ?? 'Fertilizer',
        quantityKg: String(o.qty),
        unit: 'kg',
        receivedDate: '2026-09-01',
        expiryDate: o.expiry,
        location: 'Warehouse A',
        supplier: 'CIC',
        lotNumber: o.lot ?? `LOT-${++batchSeq}`,
        qualityNotes: null,
        discarded: false,
        lastUpdatedBy: null,
        lastUpdatedOn: null,
        createdAt: NOW,
        factoryId: 1,
      } as FertilizerBatchEntity;
      void batches.save(row);
      return row;
    },

    /** Officer logs one request (one item). Returns its formatted id. */
    async request(
      qty: number,
      o: {
        estateId?: number;
        item?: string;
        method?: 'deduct' | 'cash' | 'bank';
      } = {},
    ) {
      const res = await requestService.createRequests(
        {
          estateId: o.estateId ?? 1,
          items: [{ item: o.item ?? 'Urea Fertilizer', quantityKg: qty }],
          paymentMethod: o.method ?? 'deduct',
        },
        'web',
        officer,
        NOW,
      );
      return res.requests[0].id;
    },

    /** Requested → approved (by the officer) → ready for dispatch. */
    async ready(
      qty: number,
      o: { estateId?: number; method?: 'deduct' | 'cash' | 'bank' } = {},
    ) {
      const id = await h.request(qty, o);
      await requestService.decide(id, { decision: 'approve' }, officer, NOW);
      await delivery.markReady(id, officer, NOW);
      return id;
    },

    entity(formattedId: string) {
      return view.find(formattedId);
    },

    async position(item = 'Urea Fertilizer', now: Date = NOW) {
      return (await stock.listPositions(1, now)).find((p) => p.item === item)!;
    },

    async openAttempt(formattedId: string) {
      const r = await view.find(formattedId);
      return deliveries.rows
        .filter(
          (x) =>
            x.requestId === r.id &&
            x.outcome === null &&
            x.cancelledAt === null,
        )
        .sort((a, b) => b.attemptNo - a.attemptNo)[0];
    },

    /** Agent `agentId` reports delivered at the estate. */
    delivered(
      agentId: number,
      deliveryId: number,
      qty: number,
      now: Date,
      extra: { shortfallReason?: string; syncKey?: string } = {},
    ) {
      return delivery.agentDelivered(
        d.uid(agentId),
        deliveryId,
        {
          deliveredQtyKg: qty,
          ownerName: 'K. Perera',
          ownerConfirmed: true,
          photo: { takenAt: now.toISOString() },
          recordedAt: now.toISOString(),
          syncKey: extra.syncKey ?? `sync-del-${deliveryId}-${qty}`,
          shortfallReason: extra.shortfallReason,
        },
        now,
      );
    },

    failed(agentId: number, deliveryId: number, now: Date) {
      return delivery.agentFailed(
        d.uid(agentId),
        deliveryId,
        {
          reason: 'owner_not_available',
          recordedAt: now.toISOString(),
          syncKey: `sync-fail-${deliveryId}`,
        },
        now,
      );
    },
  };
  return h;
}
