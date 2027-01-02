import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { Repository } from 'typeorm';
import type { AuditService } from '../audit/audit.service';
import { FakeRepo } from '../collections/testing/fake-repo';
import type { EstateEntity } from '../estates/estate.entity';
import type {
  EstateActor,
  PluckingAccessService,
} from '../plucking/plucking-access.service';
import type { SerialTxManager } from '../testing/tx-fakes';
import type { EstateEmployee } from '../users/estate-employee.entity';
import type { FertilizerBatchEntity } from './fertilizer-batch.entity';
import type { FertilizerItemPriceEntity } from './fertilizer-item-price.entity';
import { FertilizerOwnerService } from './fertilizer-owner.service';
import {
  at,
  buildFertilizerHarness,
  NOW,
  officer,
} from './testing/fertilizer-harness';

/**
 * #222 — the estate app's fertilizer API over the in-memory fertilizer harness: estate 1 (Green
 * Valley, owner user 501, manager user 601) and estate 2 (Hilltop, owner 502, manager 602), both
 * on factory 1's routes.
 */
const OWNER: EstateActor = { userId: 501, role: 'Estate Owner' };
const MANAGER: EstateActor = { userId: 601, role: 'Estate Manager' };
const OTHER_OWNER: EstateActor = { userId: 502, role: 'Estate Owner' };
const OTHER_MANAGER: EstateActor = { userId: 602, role: 'Estate Manager' };
const UREA = [{ item: 'Urea Fertilizer', quantityKg: 200 }];

function build() {
  const h = buildFertilizerHarness();
  h.permanent(1, 1);
  const tx = (h.requests as unknown as { manager: SerialTxManager }).manager;
  const inbox = h.inbox;
  const employees = new FakeRepo<EstateEmployee>();
  void employees.save({
    id: 31,
    user_id: 601,
    estate_id: 1,
    role: 'manager',
    name: 'L. Dias',
    is_active: true,
  } as EstateEmployee);
  void employees.save({
    id: 32,
    user_id: 602,
    estate_id: 2,
    role: 'manager',
    name: 'P. Fonseka',
    is_active: true,
  } as EstateEmployee);
  const names = new Map([
    [501, 'K. Perera'],
    [502, 'M. Silva'],
    [601, 'L. Dias'],
    [602, 'P. Fonseka'],
  ]);
  const managerOf = (userId: number) => {
    const e = employees.rows.find((x) => x.user_id === userId);
    return e
      ? { id: e.id + 100, employee_id: e.id, estate_id: e.estate_id }
      : null;
  };
  const ownedEstateIds = async (userId: number) => {
    const owner = h.owners.rows.find((o) => o.userId === userId);
    const estates = await h.estates.find();
    return estates
      .filter((e) => owner && e.ownerId === owner.id)
      .map((e) => e.id);
  };
  // the same rules as PluckingAccessService.forEstate: anyone else's estate is 404
  const access = {
    async forEstate(actor: EstateActor, estateId: number) {
      const ids =
        actor.role === 'Estate Owner'
          ? await ownedEstateIds(actor.userId)
          : [managerOf(actor.userId)?.estate_id];
      const estate = (await h.estates.find()).find((e) => e.id === estateId);
      if (!estate || !ids.includes(estateId)) {
        throw new NotFoundException('Estate not found.');
      }
      return { estate, userId: actor.userId };
    },
    ownedEstateIds,
    managerOf: (userId: number) => Promise.resolve(managerOf(userId)),
    ownerUserId: (estate: EstateEntity) =>
      Promise.resolve(
        h.owners.rows.find((o) => o.id === estate.ownerId)?.userId ?? null,
      ),
    names: (ids: number[]) =>
      Promise.resolve(new Map(ids.map((id) => [id, names.get(id) ?? '?']))),
  };
  const cast = <T>(r: unknown) => r as Repository<T & object>;
  const svc = new FertilizerOwnerService(
    cast(h.requests),
    cast(h.estates),
    cast(h.routes),
    cast(h.memberships),
    cast(h.prices),
    cast(h.charges),
    cast(h.payments),
    cast(h.deliveries),
    cast(h.events),
    cast(employees),
    access as unknown as PluckingAccessService,
    h.audit as unknown as AuditService,
  );
  /** Audit entries written so far: [actor, input]. */
  const audits = () =>
    h.audit.write.mock.calls as [
      { name: string; role: string },
      { action: string; factoryId?: number; reason?: string },
    ][];
  return { h, svc, inbox, tx, audits };
}

const factoryIds = async (h: ReturnType<typeof build>['h']) =>
  (await h.view.list(1, NOW)).map((r) => r.id);

describe("1. the owner's own request goes straight to the factory", () => {
  it('is Requested, visible to the factory, audited for that factory, with no owner step', async () => {
    const { h, svc, audits, inbox } = build();
    const res = await svc.create(OWNER, 1, { items: UREA }, NOW);
    expect(res).toMatchObject({ repeated: false, waitingForOwner: false });
    const [r] = res.requests;
    expect(r).toMatchObject({
      status: 'Requested',
      stage: 'Requested',
      askedBy: 'Estate owner',
      ownerApproval: null,
      canDecide: false,
      priceNowPerKg: 90,
      estimatedRs: 18000,
      paymentMethod: 'Deduct from tea payment',
    });
    expect(await factoryIds(h)).toEqual([r.id]);
    expect(await h.view.findOwned(r.id, 1)).toMatchObject({
      origin: 'mobile',
      ownerStatus: 'approved',
      requestedBy: null,
    });
    expect(audits().map(([, i]) => i)).toEqual([
      expect.objectContaining({
        action: 'Requested fertilizer from the estate app',
        factoryId: 1,
      }),
    ]);
    expect(inbox.rows).toHaveLength(0);
  });
});

describe("2. a manager's request waits for the owner", () => {
  it('is hidden from every factory list, count and lookup until the owner approves', async () => {
    const { h, svc, inbox, audits } = build();
    h.batch({ qty: 1000, expiry: '2027-06-30' });
    const res = await svc.create(MANAGER, 1, { items: UREA }, NOW);
    expect(res.waitingForOwner).toBe(true);
    const id = res.requests[0].id;
    expect(res.requests[0]).toMatchObject({
      stage: 'Waiting for the owner',
      askedBy: 'Estate manager',
      ownerApproval: 'pending',
      canDecide: false, // the manager can't decide it
    });

    expect(await factoryIds(h)).toEqual([]);
    await expect(h.view.findOwned(id, 1)).rejects.toThrow(NotFoundException);
    await expect(
      h.requestService.decide(id, { decision: 'approve' }, officer, NOW),
    ).rejects.toThrow(NotFoundException);
    expect(await h.position('Urea Fertilizer')).toMatchObject({
      pendingDemand: 0,
      pendingCount: 0,
    });

    // the owner is told, and sees it as theirs to decide
    expect(inbox.rows).toEqual([
      expect.objectContaining({
        userId: 501,
        type: 'fertilizer_approval',
        title: 'Fertilizer request to approve',
      }),
    ]);
    const waiting = await svc.list(OWNER, { waiting: true }, NOW);
    expect(waiting.map((r) => [r.id, r.canDecide])).toEqual([[id, true]]);
    // not the factory's yet: its audit entry carries no factory
    expect(audits()[0][1]).toMatchObject({
      action: 'Asked for fertilizer (waiting for the estate owner)',
    });
    expect(audits()[0][1].factoryId).toBeUndefined();

    // approved: the factory now sees it and can decide it
    const approved = await svc.approve(OWNER, id, undefined, NOW);
    expect(approved).toMatchObject({
      stage: 'Requested',
      ownerApproval: 'approved',
      canDecide: false,
    });
    expect(await factoryIds(h)).toEqual([id]);
    expect(await h.position('Urea Fertilizer')).toMatchObject({
      pendingDemand: 200,
      pendingCount: 1,
    });
    expect(audits().at(-1)![1]).toMatchObject({
      action: "Approved the estate manager's fertilizer request",
      factoryId: 1,
    });
    expect(inbox.rows.at(-1)).toMatchObject({
      userId: 601,
      type: 'fertilizer_update',
      title: 'Owner approved your fertilizer request',
    });
  });

  it('the same approval twice writes one timeline row and one audit entry; rejecting it after is 409', async () => {
    const { h, svc, audits } = build();
    const id = (await svc.create(MANAGER, 1, { items: UREA }, NOW)).requests[0]
      .id;
    await svc.approve(OWNER, id, undefined, NOW);
    const events = h.events.rows.length;
    const entries = audits().length;
    await svc.approve(OWNER, id, undefined, NOW);
    expect(h.events.rows.length).toBe(events);
    expect(audits().length).toBe(entries);
    await expect(svc.reject(OWNER, id, 'Too much', NOW)).rejects.toThrow(
      ConflictException,
    );
  });

  it('the owner rejects with a reason: Rejected, never seen by the factory, the manager is told why', async () => {
    const { h, svc, inbox, audits } = build();
    const id = (await svc.create(MANAGER, 1, { items: UREA }, NOW)).requests[0]
      .id;
    await expect(svc.reject(OWNER, id, '   ', NOW)).rejects.toThrow(
      BadRequestException,
    );
    const r = await svc.reject(OWNER, id, 'We still have 3 bags', NOW);
    expect(r).toMatchObject({
      status: 'Rejected',
      stage: 'Rejected by the owner',
      ownerApproval: 'rejected',
      reason: 'We still have 3 bags',
      estimatedRs: null,
    });
    expect(r.timeline.map((e) => [e.action, e.by])).toEqual([
      ['Requested by the estate manager — waiting for the owner', 'L. Dias'],
      ['Rejected by the owner', 'K. Perera'],
    ]);
    expect(await factoryIds(h)).toEqual([]);
    expect(audits().at(-1)![1]).toMatchObject({
      action: "Rejected the estate manager's fertilizer request",
      reason: 'We still have 3 bags',
    });
    expect(audits().at(-1)![1].factoryId).toBeUndefined();
    expect(inbox.rows.at(-1)).toMatchObject({
      userId: 601,
      type: 'fertilizer_update',
    });
    expect(inbox.rows.at(-1)?.body).toContain('We still have 3 bags');
    // a second tap is the same answer; approving it now is 409
    await svc.reject(OWNER, id, 'We still have 3 bags', NOW);
    expect(inbox.rows.filter((n) => n.userId === 601)).toHaveLength(1);
    await expect(svc.approve(OWNER, id, undefined, NOW)).rejects.toThrow(
      ConflictException,
    );
  });

  it("the manager can't approve or reject: only the owner decides", async () => {
    const { svc } = build();
    const id = (await svc.create(MANAGER, 1, { items: UREA }, NOW)).requests[0]
      .id;
    await expect(svc.approve(MANAGER, id, undefined, NOW)).rejects.toThrow(
      ForbiddenException,
    );
    await expect(svc.reject(MANAGER, id, 'no', NOW)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it("the owner's own request has no owner step to approve", async () => {
    const { svc } = build();
    const id = (await svc.create(OWNER, 1, { items: UREA }, NOW)).requests[0]
      .id;
    await expect(svc.approve(OWNER, id, undefined, NOW)).rejects.toThrow(
      ConflictException,
    );
  });
});

describe('3. only your own estates', () => {
  it("another owner or another estate's manager gets 404 for the estate and its requests", async () => {
    const { svc } = build();
    const id = (await svc.create(MANAGER, 1, { items: UREA }, NOW)).requests[0]
      .id;
    for (const actor of [OTHER_OWNER, OTHER_MANAGER]) {
      await expect(svc.detail(actor, id, NOW)).rejects.toThrow(
        NotFoundException,
      );
      await expect(svc.list(actor, { estateId: 1 }, NOW)).rejects.toThrow(
        NotFoundException,
      );
      await expect(svc.listPrices(actor, 1, NOW)).rejects.toThrow(
        NotFoundException,
      );
      await expect(svc.create(actor, 1, { items: UREA }, NOW)).rejects.toThrow(
        NotFoundException,
      );
    }
    await expect(svc.approve(OTHER_OWNER, id, undefined, NOW)).rejects.toThrow(
      NotFoundException,
    );
    await expect(svc.listCharges(OTHER_OWNER, 1)).rejects.toThrow(
      NotFoundException,
    );
    // their own lists don't include it
    expect(await svc.list(OTHER_OWNER, {}, NOW)).toEqual([]);
    expect(await svc.list(OTHER_MANAGER, {}, NOW)).toEqual([]);
    expect((await svc.list(MANAGER, {}, NOW)).map((r) => r.id)).toEqual([id]);
  });

  it("what the owner owes is the owner's only", async () => {
    const { svc } = build();
    await expect(svc.listCharges(MANAGER)).rejects.toThrow(ForbiddenException);
  });
});

describe('4. a repeated tap', () => {
  it('two identical orders at once make one order; a different quantity is a new one', async () => {
    const { h, svc, tx } = build();
    const [a, b] = await Promise.all([
      svc.create(MANAGER, 1, { items: UREA }, NOW),
      svc.create(MANAGER, 1, { items: UREA }, NOW),
    ]);
    expect(a.orderRef).toBe(b.orderRef);
    expect([a.repeated, b.repeated].sort()).toEqual([false, true]);
    expect(h.requests.rows).toHaveLength(1);
    expect(
      tx.queries.filter((q) => q.sql.includes('pg_advisory_xact_lock')),
    ).toHaveLength(2);

    const c = await svc.create(
      MANAGER,
      1,
      { items: [{ item: 'Urea Fertilizer', quantityKg: 150 }] },
      NOW,
    );
    expect(c.repeated).toBe(false);
    expect(h.requests.rows).toHaveLength(2);
    // the same order 11 minutes later is a new order
    const later = new Date(NOW.getTime() + 11 * 60 * 1000);
    expect(
      (await svc.create(MANAGER, 1, { items: UREA }, later)).repeated,
    ).toBe(false);
  });
});

describe('5. prices', () => {
  it("shows today's price, and an item without one can't be asked for", async () => {
    const { svc } = build();
    // #192 PR 2: every active item of the factory's list, by name
    expect(await svc.listPrices(MANAGER, 1, NOW)).toEqual([
      expect.objectContaining({ item: 'Dolomite', priceSet: false }),
      expect.objectContaining({ item: 'Rice', noCharge: true }),
      expect.objectContaining({
        item: 'Urea Fertilizer',
        ratePerKg: 90,
        unit: 'kg',
      }),
    ]);
    await expect(
      svc.create(
        OWNER,
        1,
        { items: [{ item: 'Dolomite', quantityKg: 50 }] },
        NOW,
      ),
    ).rejects.toThrow(/no price yet/);
  });
});

describe('5b. each factory its own prices (F8a)', () => {
  /** A factory-2 price row: never shown to, or used for, factory 1's estates. */
  const priceAt = (
    factoryId: number,
    item: string,
    rate: string,
    effectiveDate = '2026-01-01',
  ) =>
    ({
      item,
      ratePerKg: rate,
      pricePerUnit: rate,
      unit: 'kg',
      bagSizeKg: null,
      effectiveDate,
      setBy: 'seed',
      reason: 'test',
      cancelledAt: null,
      cancelledBy: null,
      cancelReason: null,
      factoryId,
    }) as FertilizerItemPriceEntity;
  /** The error body the app reads: the fixed code next to the message. */
  const refusalOf = async (p: Promise<unknown>) => {
    const e = await p.then(
      () => null,
      (err: unknown) => err,
    );
    expect(e).toBeInstanceOf(BadRequestException);
    return (e as BadRequestException).getResponse();
  };

  it("lists only the route factory's prices, never another factory's", async () => {
    const { h, svc } = build();
    h.prices.seed(
      priceAt(2, 'Urea Fertilizer', '500.00', '2026-06-01'),
      priceAt(2, 'Dolomite', '30.00'),
    );
    const list = await svc.listPrices(OWNER, 1, NOW);
    expect(list.find((p) => p.item === 'Urea Fertilizer')).toEqual({
      item: 'Urea Fertilizer',
      priceSet: true,
      ratePerKg: 90,
      unit: 'kg',
      bagSizeKg: null,
      pricePerUnit: 90,
      effectiveDate: '2026-01-01',
      kind: 'Fertilizer',
      category: null,
      description: null,
      noCharge: false,
      canOrder: true,
    });
    // factory 2's Dolomite price never shows here
    expect(list.find((p) => p.item === 'Dolomite')).toMatchObject({
      priceSet: false,
      ratePerKg: null,
      canOrder: false,
    });
    // Dolomite is priced only at factory 2: factory 1's estate can't ask for it
    await expect(
      svc.create(
        OWNER,
        1,
        { items: [{ item: 'Dolomite', quantityKg: 50 }] },
        NOW,
      ),
    ).rejects.toThrow(/"Dolomite" has no price yet/);
  });

  it("a fertilizer item this factory has but no price for is listed as not set, and can't be asked for", async () => {
    const { h, svc } = build();
    h.prices.seed(priceAt(2, 'Dolomite', '30.00'));
    h.batches.seed({ item: 'Dolomite', factoryId: 1 } as FertilizerBatchEntity);
    expect(await svc.listPrices(MANAGER, 1, NOW)).toEqual([
      {
        item: 'Dolomite',
        priceSet: false,
        ratePerKg: null,
        unit: null,
        bagSizeKg: null,
        pricePerUnit: null,
        effectiveDate: null,
        kind: 'Fertilizer',
        category: null,
        description: null,
        noCharge: false,
        canOrder: false,
      },
      expect.objectContaining({ item: 'Rice', canOrder: true }),
      expect.objectContaining({ item: 'Urea Fertilizer', priceSet: true }),
    ]);
    await expect(
      svc.create(
        OWNER,
        1,
        { items: [{ item: 'Dolomite', quantityKg: 50 }] },
        NOW,
      ),
    ).rejects.toThrow(/"Dolomite" has no price yet/);
    expect(h.requests.rows).toHaveLength(0);
  });

  it("someone else's estate is 404 with no reason, before anything else is checked", async () => {
    const { h, svc } = build();
    // even when estate 1 couldn't ask anyway, a stranger learns nothing about why
    h.estates.rows.find((e) => e.id === 1)!.routeId = null;
    for (const p of [
      svc.listPrices(OTHER_OWNER, 1, NOW),
      svc.listPrices(OTHER_MANAGER, 1, NOW),
      svc.create(OTHER_OWNER, 1, { items: UREA }, NOW),
    ]) {
      const e = await p.then(
        () => null,
        (err: unknown) => err,
      );
      expect(e).toBeInstanceOf(NotFoundException);
      expect((e as NotFoundException).getResponse()).not.toHaveProperty('code');
    }
  });

  it.each([
    [
      'ESTATE_INACTIVE',
      'Green Valley Estate is not active.',
      (h: ReturnType<typeof build>['h']) => {
        h.estates.rows.find((e) => e.id === 1)!.status = 'inactive';
      },
    ],
    [
      'NO_ROUTE',
      "Green Valley Estate has no route yet — fertilizer is delivered on the estate's route.",
      (h: ReturnType<typeof build>['h']) => {
        h.estates.rows.find((e) => e.id === 1)!.routeId = null;
      },
    ],
    [
      'NOT_APPROVED',
      "Green Valley Estate doesn't supply the factory of its route yet.",
      (h: ReturnType<typeof build>['h']) => {
        h.memberships.rows.find((m) => m.estateId === 1)!.status = 'pending';
      },
    ],
  ])(
    '%s: the price list and asking give the same code and message',
    async (code, message, setUp) => {
      const { h, svc } = build();
      setUp(h);
      const body = { statusCode: 400, error: 'Bad Request', code, message };
      expect(await refusalOf(svc.listPrices(OWNER, 1, NOW))).toEqual(body);
      expect(await refusalOf(svc.listPrices(MANAGER, 1, NOW))).toEqual(body);
      expect(
        await refusalOf(svc.create(OWNER, 1, { items: UREA }, NOW)),
      ).toEqual(body);
      expect(h.requests.rows).toHaveLength(0);
    },
  );

  it("an open request's price now is its own factory's", async () => {
    const { h, svc } = build();
    const [r] = (await svc.create(OWNER, 1, { items: UREA }, NOW)).requests;
    h.prices.seed(priceAt(2, 'Urea Fertilizer', '500.00', '2026-06-01'));
    expect((await svc.detail(OWNER, r.id, NOW)).priceNowPerKg).toBe(90);
  });
});

describe('6. the whole story', () => {
  it('manager asks → owner approves → factory approves → delivered → charge the owner sees', async () => {
    const { h, svc } = build();
    h.batch({ qty: 1000, expiry: '2027-06-30' });
    const id = (await svc.create(MANAGER, 1, { items: UREA }, NOW)).requests[0]
      .id;
    await svc.approve(OWNER, id, undefined, NOW);
    await h.requestService.decide(id, { decision: 'approve' }, officer, NOW);
    await h.delivery.markReady(id, officer, NOW);
    const attempt = await h.openAttempt(id);
    expect((await svc.detail(OWNER, id, NOW)).deliveryDate).toBe(
      attempt.scheduledDate,
    );
    await h.delivery.handover(id, 200, officer, at(attempt.scheduledDate));
    await h.delivery.agentPickup(
      h.uid(1),
      attempt.id,
      {
        qtyKg: 200,
        recordedAt: at(attempt.scheduledDate).toISOString(),
        syncKey: 'pickup-1',
      },
      at(attempt.scheduledDate),
    );
    await h.delivered(1, attempt.id, 200, at(attempt.scheduledDate));

    const seen = await svc.detail(OWNER, id, NOW);
    expect(seen).toMatchObject({
      status: 'Delivered',
      ratePerKg: 90,
      deliveredQtyKg: 200,
      estimatedRs: 18000,
    });
    expect(seen.timeline.map((e) => e.by)).toEqual(
      expect.arrayContaining(['L. Dias', 'K. Perera', 'Factory']),
    );
    // staff names never reach the estate app
    expect(seen.timeline.map((e) => e.by)).not.toContain(officer.name);

    const owed = await svc.listCharges(OWNER);
    expect(owed.outstandingRs).toBe(18000);
    expect(owed.estates).toEqual([
      expect.objectContaining({
        estateId: 'EST-0001',
        chargedRs: 18000,
        outstandingRs: 18000,
        charges: [
          expect.objectContaining({
            requestId: id,
            item: 'Urea Fertilizer',
            quantityKg: 200,
            ratePerKg: 90,
            totalRs: 18000,
            status: 'Pending deduction',
          }),
        ],
      }),
    ]);
  });
});

describe('7. who chooses the payment method (decision 4)', () => {
  it('the owner chooses it when asking; nothing chosen is deduct from the tea payment', async () => {
    const { h, svc } = build();
    const cash = await svc.create(
      OWNER,
      1,
      { items: UREA, paymentMethod: 'cash' },
      NOW,
    );
    expect(cash.requests[0]).toMatchObject({
      paymentMethod: 'Cash',
      paymentMethodCode: 'cash',
      paymentMethodLock: null,
    });
    expect((await h.view.findOwned(cash.requests[0].id, 1)).paymentMethod).toBe(
      'cash',
    );
    const plain = await svc.create(OTHER_OWNER, 2, { items: UREA }, NOW);
    expect(plain.requests[0]).toMatchObject({
      paymentMethod: 'Deduct from tea payment',
      paymentMethodCode: 'deduct',
    });
  });

  it("a manager can't choose it: 403, and nothing is written", async () => {
    const { h, svc, inbox } = build();
    await expect(
      svc.create(MANAGER, 1, { items: UREA, paymentMethod: 'bank' }, NOW),
    ).rejects.toThrow(
      new ForbiddenException(
        'Only the estate owner chooses the payment method.',
      ),
    );
    expect(h.requests.rows).toHaveLength(0);
    expect(inbox.rows).toHaveLength(0);
    // without one, the manager's request starts as deduct
    const res = await svc.create(MANAGER, 1, { items: UREA }, NOW);
    expect(res.requests[0].paymentMethodCode).toBe('deduct');
  });

  it("the owner chooses it when approving a manager's request: timeline, audit before → after", async () => {
    const { h, svc, audits } = build();
    const id = (await svc.create(MANAGER, 1, { items: UREA }, NOW)).requests[0]
      .id;
    const approved = await svc.approve(OWNER, id, 'bank', NOW);
    expect(approved).toMatchObject({
      paymentMethod: 'Bank transfer',
      paymentMethodCode: 'bank',
    });
    expect((await h.view.findOwned(id, 1)).paymentMethod).toBe('bank');
    expect(h.events.rows.at(-1)!.note).toBe(
      'Payment: Bank transfer (chosen by the owner)',
    );
    const entry = audits().at(-1)![1] as {
      before?: unknown;
      after?: unknown;
      action: string;
    };
    expect(entry).toMatchObject({
      action: "Approved the estate manager's fertilizer request",
      before: { paymentMethod: 'deduct' },
      after: { paymentMethod: 'bank' },
    });
    // the factory then sees the owner's method and may still change it before pickup
    const changed = await h.requestService.setPaymentMethod(
      id,
      'cash',
      officer,
      NOW,
    );
    expect(changed.payment.method).toBe('cash');
  });

  it('approving without a method keeps deduct and records no change', async () => {
    const { h, svc, audits } = build();
    const id = (await svc.create(MANAGER, 1, { items: UREA }, NOW)).requests[0]
      .id;
    const approved = await svc.approve(OWNER, id, undefined, NOW);
    expect(approved.paymentMethodCode).toBe('deduct');
    expect(h.events.rows.at(-1)!.note).toBe('Payment: Deduct from tea payment');
    expect(audits().at(-1)![1]).not.toHaveProperty('before');
  });

  it('a repeated tap with another payment method is a new order', async () => {
    const { h, svc } = build();
    const a = await svc.create(
      OWNER,
      1,
      { items: UREA, paymentMethod: 'cash' },
      NOW,
    );
    const b = await svc.create(
      OWNER,
      1,
      { items: UREA, paymentMethod: 'cash' },
      NOW,
    );
    expect(b).toMatchObject({ repeated: true, orderRef: a.orderRef });
    const c = await svc.create(
      OWNER,
      1,
      { items: UREA, paymentMethod: 'bank' },
      NOW,
    );
    expect(c.repeated).toBe(false);
    expect(h.requests.rows).toHaveLength(2);
  });

  it('after pickup the owner sees the method as locked, with the reason', async () => {
    const { h, svc } = build();
    h.batch({ qty: 1000, expiry: '2027-06-30' });
    const id = (await svc.create(OWNER, 1, { items: UREA }, NOW)).requests[0]
      .id;
    await h.requestService.decide(id, { decision: 'approve' }, officer, NOW);
    await h.delivery.markReady(id, officer, NOW);
    const attempt = await h.openAttempt(id);
    expect((await svc.detail(OWNER, id, NOW)).paymentMethodLock).toBeNull();
    await h.delivery.handover(id, 200, officer, at(attempt.scheduledDate));
    expect((await svc.detail(OWNER, id, NOW)).paymentMethodLock).toBe(
      "The payment method can't be changed after pickup.",
    );
  });
});

describe('8. beneficiary items (#192 PR 2)', () => {
  const RICE = [{ item: 'Rice', quantityKg: 25 }];

  it('the list has every active item with its kind; a beneficiary item with no price is "No charge" and can be ordered', async () => {
    const { svc } = build();
    expect(await svc.listPrices(OWNER, 1, NOW, 'Beneficiary')).toEqual([
      {
        item: 'Rice',
        priceSet: false,
        ratePerKg: null,
        unit: null,
        bagSizeKg: null,
        pricePerUnit: null,
        effectiveDate: null,
        kind: 'Beneficiary',
        category: 'Rice',
        description: null,
        noCharge: true,
        canOrder: true,
      },
    ]);
    expect(
      (await svc.listPrices(OWNER, 1, NOW, 'Fertilizer')).map((p) => [
        p.item,
        p.canOrder,
      ]),
    ).toEqual([
      ['Dolomite', false],
      ['Urea Fertilizer', true],
    ]);
  });

  it('an inactive item is left out and refused', async () => {
    const { h, svc } = build();
    h.supplyItems.rows.find(
      (i) => i.factoryId === 1 && i.name === 'Rice',
    )!.active = false;
    expect(
      (await svc.listPrices(OWNER, 1, NOW)).map((p) => p.item),
    ).not.toContain('Rice');
    // plain words for the estate app: the owner can't open the Items page
    await expect(svc.create(OWNER, 1, { items: RICE }, NOW)).rejects.toThrow(
      new BadRequestException(
        'The factory has stopped Rice. Please contact the factory.',
      ),
    );
    expect(h.requests.rows).toHaveLength(0);
  });

  it("an item not on the factory's list is refused with a clear 400", async () => {
    const { h, svc } = build();
    await expect(
      svc.create(OWNER, 1, { items: [{ item: 'Dhal', quantityKg: 5 }] }, NOW),
    ).rejects.toThrow(
      new BadRequestException("Dhal isn't on the factory's item list."),
    );
    expect(h.requests.rows).toHaveLength(0);
  });

  it('the owner orders a free item: kind Beneficiary, "No charge", nothing estimated', async () => {
    const { svc } = build();
    const [r] = (
      await svc.create(
        OWNER,
        1,
        { items: [{ item: 'rice', quantityKg: 25 }] },
        NOW,
      )
    ).requests;
    expect(r).toMatchObject({
      item: 'Rice',
      kind: 'Beneficiary',
      noCharge: true,
      ratePerKg: null,
      priceNowPerKg: null,
      estimatedRs: 0,
    });
    const [u] = (await svc.create(OWNER, 1, { items: UREA }, NOW)).requests;
    expect(u).toMatchObject({
      kind: 'Fertilizer',
      noCharge: false,
      priceNowPerKg: 90,
    });
  });

  it('the notice to the owner names the kind of request', async () => {
    const { h, svc } = build();
    await svc.create(MANAGER, 1, { items: RICE }, NOW);
    await svc.create(
      MANAGER,
      1,
      { items: [...UREA, { item: 'Rice', quantityKg: 5 }] },
      NOW,
    );
    expect(h.inbox.rows.map((n) => n.title)).toEqual([
      'Beneficiary item request to approve',
      'Fertilizer and beneficiary item request to approve',
    ]);
  });

  it('manager asks → owner approves → factory approves → delivered: nothing is owed', async () => {
    const { h, svc } = build();
    h.batch({
      item: 'Rice',
      category: 'Beneficiary',
      qty: 500,
      expiry: '2027-06-30',
    });
    const id = (await svc.create(MANAGER, 1, { items: RICE }, NOW)).requests[0]
      .id;
    await svc.approve(OWNER, id, undefined, NOW);
    await h.requestService.decide(id, { decision: 'approve' }, officer, NOW);
    await h.delivery.markReady(id, officer, NOW);
    const attempt = await h.openAttempt(id);
    const day = at(attempt.scheduledDate);
    await h.delivery.handover(id, 25, officer, day);
    await h.delivery.agentPickup(
      h.uid(1),
      attempt.id,
      { qtyKg: 25, recordedAt: day.toISOString(), syncKey: 'pickup-rice' },
      day,
    );
    await h.delivered(1, attempt.id, 25, day);

    expect(await svc.detail(OWNER, id, NOW)).toMatchObject({
      status: 'Delivered',
      kind: 'Beneficiary',
      noCharge: true,
      ratePerKg: null,
      estimatedRs: 0,
    });
    expect(h.charges.rows).toHaveLength(0);
    const owed = await svc.listCharges(OWNER);
    expect(owed.outstandingRs).toBe(0);
  });
});

describe("9. the owner approves a manager's request whose item the factory stopped (#192 PR 2)", () => {
  const STOPPED =
    'The factory has stopped Urea Fertilizer. Please contact the factory.';
  const stopUrea = (h: ReturnType<typeof build>['h']) =>
    h.supplyItemService.update(
      h.supplyItems.rows.find(
        (i) => i.factoryId === 1 && i.name === 'Urea Fertilizer',
      )!.id,
      { active: false },
      officer,
    );

  it('approving is refused in plain words; nothing changes and the factory never sees it', async () => {
    const { h, svc } = build();
    const id = (await svc.create(MANAGER, 1, { items: UREA }, NOW)).requests[0]
      .id;
    await stopUrea(h);
    await expect(svc.approve(OWNER, id, undefined, NOW)).rejects.toThrow(
      new ConflictException(STOPPED),
    );
    const view = await svc.detail(OWNER, id, NOW);
    expect(view).toMatchObject({ ownerApproval: 'pending', canDecide: true });
    expect(await factoryIds(h)).toEqual([]);
  });

  it('rejecting it still works', async () => {
    const { h, svc } = build();
    const id = (await svc.create(MANAGER, 1, { items: UREA }, NOW)).requests[0]
      .id;
    await stopUrea(h);
    const rejected = await svc.reject(OWNER, id, 'The factory stopped it', NOW);
    expect(rejected).toMatchObject({ ownerApproval: 'rejected' });
  });

  it('is checked inside the transaction: stopped while the owner had the screen open', async () => {
    const { h, svc } = build();
    const id = (await svc.create(MANAGER, 1, { items: UREA }, NOW)).requests[0]
      .id;
    // the owner's row lock only happens inside the approval's transaction
    const repo = h.requests as unknown as {
      findOne: (opts: { lock?: unknown }) => Promise<unknown>;
    };
    const original = repo.findOne.bind(repo) as typeof repo.findOne;
    let done = false;
    repo.findOne = (opts) => {
      if (opts.lock && !done) {
        done = true;
        h.supplyItems.rows.find(
          (i) => i.factoryId === 1 && i.name === 'Urea Fertilizer',
        )!.active = false;
      }
      return original(opts);
    };
    await expect(svc.approve(OWNER, id, undefined, NOW)).rejects.toThrow(
      STOPPED,
    );
    expect((await svc.detail(OWNER, id, NOW)).ownerApproval).toBe('pending');
  });

  it('approved by the owner before the factory stopped it: the Officer then sees the factory wording', async () => {
    const { h, svc } = build();
    const id = (await svc.create(MANAGER, 1, { items: UREA }, NOW)).requests[0]
      .id;
    await svc.approve(OWNER, id, undefined, NOW);
    await stopUrea(h);
    await expect(
      h.requestService.decide(id, { decision: 'approve' }, officer, NOW),
    ).rejects.toThrow(
      'Urea Fertilizer was deactivated on the Items page after this request was made. Reactivate it to approve, or reject the request.',
    );
  });
});
