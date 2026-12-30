import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { fertilizerOutstanding } from './fertilizer-balance';
import {
  assertTransition,
  attemptLabel,
  PAYMENT_LOCKED_AFTER_PICKUP,
  PAYMENT_LOCKED_CHARGED,
  paymentMethodLockReason,
  paymentStatus,
} from './fertilizer-flow';
import { planFefo } from './fertilizer-stock-ledger.service';
import type { FertilizerViewService } from './fertilizer-view.service';
import {
  admin,
  at,
  buildFertilizerHarness,
  manager,
  NOW,
  officer,
  TODAY,
} from './testing/fertilizer-harness';
import { atTheSameMoment } from '../testing/tx-fakes';

// TODAY (2026-10-09) is a Friday. Every route runs daily in the harness, so markReady lands on
// the next day; agent 1 permanently holds Route 1 (Green Valley's route) unless a spec says not.
const D1 = '2026-10-10';
const D2 = '2026-10-11';
const D3 = '2026-10-12';

function scenario(settings = {}) {
  const h = buildFertilizerHarness(settings);
  h.permanent(1, 1);
  h.permanent(2, 2);
  return h;
}

describe('1. approval commits stock FEFO', () => {
  it('a partial approval commits exactly the approved quantity, earliest expiry first', async () => {
    const h = scenario();
    const later = h.batch({ qty: 300, expiry: '2027-03-01', lot: 'LATE' });
    const sooner = h.batch({ qty: 200, expiry: '2026-12-01', lot: 'SOON' });
    const id = await h.request(400);

    await expect(
      h.requestService.decide(
        id,
        { decision: 'approve', approvedQtyKg: 350 },
        officer,
        NOW,
      ),
    ).rejects.toThrow(/reason for the partial approval/);

    const res = await h.requestService.decide(
      id,
      {
        decision: 'approve',
        approvedQtyKg: 350,
        reason: 'Stock is tight this month',
      },
      officer,
      NOW,
    );
    expect(res).toMatchObject({
      status: 'Partially approved',
      approvedQtyKg: 350,
      committedKg: 350,
      decisionReason: 'Stock is tight this month',
      ratePerKg: 90,
    });
    expect(res.allocations).toEqual([
      expect.objectContaining({
        lotNumber: 'SOON',
        qtyKg: 200,
        state: 'active',
      }),
      expect.objectContaining({
        lotNumber: 'LATE',
        qtyKg: 150,
        state: 'active',
      }),
    ]);
    expect(await h.position()).toMatchObject({
      onHand: 500,
      committed: 350,
      available: 150,
    });
    expect(sooner.quantityKg).toBe('200'); // approval moves nothing physically
    expect(later.quantityKg).toBe('300');
  });

  it('two requests can never be promised the same stock', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const a = await h.request(400);
    const b = await h.request(200, { estateId: 2 });
    await h.requestService.decide(a, { decision: 'approve' }, officer, NOW);
    await expect(
      h.requestService.decide(b, { decision: 'approve' }, officer, NOW),
    ).rejects.toThrow(/Only 100 kg of Urea Fertilizer is available/);
    expect((await h.entity(b)).status).toBe('Requested');
    expect(await h.position()).toMatchObject({
      committed: 400,
      available: 100,
    });
  });

  it('ignores expired and discarded batches', async () => {
    const h = scenario();
    h.batch({ qty: 300, expiry: '2026-09-01' }); // already expired
    const discarded = h.batch({ qty: 300, expiry: '2027-01-01' });
    discarded.discarded = true;
    h.batch({ qty: 100, expiry: '2027-01-01' });
    const id = await h.request(150);
    await expect(
      h.requestService.decide(id, { decision: 'approve' }, officer, NOW),
    ).rejects.toThrow(ConflictException);
  });

  it('rejection needs a reason, commits nothing and tells the owner', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.request(100);
    await expect(
      h.requestService.decide(id, { decision: 'reject' }, officer, NOW),
    ).rejects.toThrow(BadRequestException);
    const res = await h.requestService.decide(
      id,
      { decision: 'reject', reason: 'Duplicate request' },
      officer,
      NOW,
    );
    expect(res).toMatchObject({
      status: 'Rejected',
      committedKg: 0,
      decisionReason: 'Duplicate request',
    });
    expect(h.notices.rows.map((n) => n.kind)).toEqual(['rejected']);
  });

  it('refuses approval when the item has no price', async () => {
    const h = scenario();
    h.batch({ item: 'Dolomite', qty: 500, expiry: '2027-01-01' });
    const id = await h.request(100, {});
    const dolomite = await h.requestService.createRequests(
      {
        estateId: 1,
        items: [{ item: 'Dolomite', quantityKg: 100 }],
        paymentMethod: 'cash',
      },
      'web',
      officer,
      NOW,
    );
    await expect(
      h.requestService.decide(
        dolomite.requests[0].id,
        { decision: 'approve' },
        officer,
        NOW,
      ),
    ).rejects.toThrow(/No price is set for Dolomite/);
    expect(id).toBeDefined();
  });

  it('above the limit the Officer commits stock and a Factory Manager signs off', async () => {
    const h = scenario();
    h.batch({ qty: 1000, expiry: '2027-01-01' });
    const id = await h.request(600);
    const pending = await h.requestService.decide(
      id,
      { decision: 'approve' },
      officer,
      NOW,
    );
    expect(pending).toMatchObject({
      status: 'Awaiting manager approval',
      committedKg: 600,
      needsManager: true,
    });
    expect(h.notices.rows).toHaveLength(0); // the owner hears once it's final

    // separation of duties, data-driven
    await expect(
      h.requestService.managerDecide(id, { decision: 'approve' }, officer, NOW),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      h.requestService.decide(
        await h.request(10),
        { decision: 'approve' },
        manager,
        NOW,
      ),
    ).rejects.toThrow(ForbiddenException);

    const done = await h.requestService.managerDecide(
      id,
      { decision: 'approve' },
      manager,
      NOW,
    );
    expect(done).toMatchObject({
      status: 'Approved',
      managerDecidedBy: 'R. Jayasuriya',
    });
    expect(h.notices.rows.map((n) => n.kind)).toEqual(['approved']);
  });

  it('a manager rejection releases the committed stock', async () => {
    const h = scenario();
    h.batch({ qty: 1000, expiry: '2027-01-01' });
    const id = await h.request(600);
    await h.requestService.decide(id, { decision: 'approve' }, officer, NOW);
    const res = await h.requestService.managerDecide(
      id,
      { decision: 'reject', reason: 'Owner is over his credit limit' },
      manager,
      NOW,
    );
    expect(res).toMatchObject({ status: 'Rejected', committedKg: 0 });
    expect(await h.position()).toMatchObject({ committed: 0, available: 1000 });
  });
});

describe('decisions at the same moment, and a failed audit write', () => {
  const officer2 = {
    name: 'N. Perera',
    role: 'Officer',
    sub: 110,
    factoryId: 1,
  };
  const manager2 = {
    name: 'T. Silva',
    role: 'Manager',
    sub: 111,
    factoryId: 1,
  };
  const decisions = (h: ReturnType<typeof scenario>) =>
    (h.audit.write.mock.calls as Array<[unknown, { action: string }]>).filter(
      ([, input]) => /approved|rejected/i.test(input.action),
    );

  it('approve and reject at the same moment: one wins, the other gets 409, stock matches the winner', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.request(200);
    const settled = await Promise.allSettled([
      h.requestService.decide(id, { decision: 'approve' }, officer, NOW),
      h.requestService.decide(
        id,
        { decision: 'reject', reason: 'Owner asked to cancel' },
        officer2,
        NOW,
      ),
    ]);
    expect(settled.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const lost = settled.find((r) => r.status === 'rejected');
    expect((lost as PromiseRejectedResult).reason).toBeInstanceOf(
      ConflictException,
    );
    const approved = h.requests.rows[0].status !== 'Rejected';
    expect(await h.position()).toMatchObject({
      committed: approved ? 200 : 0,
    });
    expect(h.notices.rows).toHaveLength(1);
    expect(decisions(h)).toHaveLength(1);
  });

  it('two approvals at the same moment commit the stock once', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.request(200);
    const settled = await Promise.allSettled([
      h.requestService.decide(id, { decision: 'approve' }, officer, NOW),
      h.requestService.decide(id, { decision: 'approve' }, officer2, NOW),
    ]);
    expect(settled.map((r) => r.status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    expect(await h.position()).toMatchObject({ committed: 200 });
    expect(h.allocations.rows).toHaveLength(1);
  });

  it('a failed audit write cancels an approval: still Requested, no stock committed, no notice', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.request(200);
    const eventsBefore = h.events.rows.length;
    h.audit.write.mockRejectedValueOnce(new Error('audit table unavailable'));
    await expect(
      h.requestService.decide(id, { decision: 'approve' }, officer, NOW),
    ).rejects.toThrow('audit table unavailable');
    expect(h.requests.rows[0].status).toBe('Requested');
    expect(await h.position()).toMatchObject({ committed: 0 });
    expect(h.allocations.rows).toEqual([]);
    expect(h.notices.rows).toEqual([]);
    expect(h.events.rows).toHaveLength(eventsBefore);
  });

  it('manager approve and reject at the same moment: one wins, stock matches the winner', async () => {
    const h = scenario();
    h.batch({ qty: 1000, expiry: '2027-01-01' });
    const id = await h.request(600);
    await h.requestService.decide(id, { decision: 'approve' }, officer, NOW);
    const settled = await Promise.allSettled([
      h.requestService.managerDecide(id, { decision: 'approve' }, manager, NOW),
      h.requestService.managerDecide(
        id,
        { decision: 'reject', reason: 'Over the credit limit' },
        manager2,
        NOW,
      ),
    ]);
    expect(settled.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const lost = settled.find((r) => r.status === 'rejected');
    expect((lost as PromiseRejectedResult).reason).toBeInstanceOf(
      ConflictException,
    );
    const approved = h.requests.rows[0].status === 'Approved';
    expect(await h.position()).toMatchObject({
      committed: approved ? 600 : 0,
    });
    expect(h.notices.rows).toHaveLength(1);
  });

  it('a failed audit write cancels a manager rejection: still waiting, the stock still committed', async () => {
    const h = scenario();
    h.batch({ qty: 1000, expiry: '2027-01-01' });
    const id = await h.request(600);
    await h.requestService.decide(id, { decision: 'approve' }, officer, NOW);
    h.audit.write.mockRejectedValueOnce(new Error('audit table unavailable'));
    await expect(
      h.requestService.managerDecide(
        id,
        { decision: 'reject', reason: 'Over the credit limit' },
        manager,
        NOW,
      ),
    ).rejects.toThrow('audit table unavailable');
    expect(h.requests.rows[0].status).toBe('Awaiting manager approval');
    expect(await h.position()).toMatchObject({ committed: 600 });
    expect(h.notices.rows).toEqual([]);
  });
});

describe('2. dispatch follows the route', () => {
  it('goes on the estate’s stop on the route’s next collection day', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    h.pattern(1, [1, 4]); // Route 1: Mon/Thu — today is Friday
    const id = await h.ready(200);
    const r = await h.view.detail(id);
    expect(r).toMatchObject({
      status: 'Ready for dispatch',
      attemptLabel: 'Attempt 1 of 3',
    });
    expect(r.attempt).toMatchObject({
      scheduledDate: D3,
      routeName: 'Route 1',
      agentId: 1,
      pinned: false,
    });
    expect(h.notices.rows.map((n) => [n.kind, n.payload.date])).toEqual([
      ['approved', undefined],
      ['dispatched', D3],
    ]);
  });

  it('a task follows a cover agent before pickup, then stays with whoever picked it up', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.ready(200); // attempt on D1
    const cover = h.cover(1, 3, 'ACTIVE', { validFrom: D1, validTo: D1 });

    expect(
      (await h.delivery.agentTasks(h.uid(3), at(D1))).map((t) => t.requestId),
    ).toEqual([id]);
    expect(await h.delivery.agentTasks(h.uid(1), at(D1))).toEqual([]);
    expect((await h.view.detail(id)).attempt).toMatchObject({
      agentId: 3,
      covering: true,
    });

    await h.delivery.handover(id, 200, officer, at(D1));
    cover.status = 'CANCELLED'; // the cover ends after pickup…
    expect((await h.delivery.agentTasks(h.uid(3), at(D1)))[0]).toMatchObject({
      stage: 'carrying',
      qtyKg: 200,
    });
    expect(await h.delivery.agentTasks(h.uid(1), at(D1))).toEqual([]); // …the fertilizer stays with agent 3
  });

  it('moves to the next collection day when its date is taken off the route schedule', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.ready(200); // D1
    await h.schedule.addOverride(
      1,
      { date: D1, kind: 'CANCEL', reason: 'Poya day' },
      officer as never,
      NOW,
    );
    await h.delivery.reconcile(NOW);
    expect((await h.view.detail(id)).attempt?.scheduledDate).toBe(D2);
    expect(
      h.notices.rows
        .filter((n) => n.kind === 'dispatched')
        .map((n) => n.payload.date),
    ).toEqual([D1, D2]);
  });

  it('an officer can move the delivery to today, but only to a day the route runs', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.ready(200);
    h.pattern(1, [5, 6]); // Fri (today) / Sat (D1)
    await expect(
      h.delivery.changeDate(id, D2, 'x', officer, NOW),
    ).rejects.toThrow(/doesn't run on 2026-10-11/);
    const res = await h.delivery.changeDate(
      id,
      TODAY,
      'Owner needs it before the rain',
      officer,
      NOW,
    );
    expect(res.attempt?.scheduledDate).toBe(TODAY);
  });

  it('only the agent who has it can act on it', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.ready(200);
    const attempt = await h.openAttempt(id);
    await expect(h.delivered(1, attempt.id, 200, at(D1))).rejects.toThrow(
      /handover yet/,
    );
    await h.delivery.handover(id, 200, officer, at(D1));
    await expect(h.delivered(2, attempt.id, 200, at(D1))).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('3. pickup', () => {
  it('lowers On Hand and Committed by the handed-over quantity', async () => {
    const h = scenario();
    const b = h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.ready(200);
    expect(await h.position('Urea Fertilizer', at(D1))).toMatchObject({
      onHand: 500,
      committed: 200,
      available: 300,
    });

    await expect(h.delivery.handover(id, 150, officer, at(D1))).rejects.toThrow(
      /hand over exactly that/,
    );
    const res = await h.delivery.handover(id, 200, officer, at(D1));

    expect(res).toMatchObject({ status: 'Picked up', committedKg: 0 });
    expect(res.attempt).toMatchObject({
      pinned: true,
      agentId: 1,
      handoverQtyKg: 200,
    });
    expect(await h.position('Urea Fertilizer', at(D1))).toMatchObject({
      onHand: 300,
      committed: 0,
      available: 300,
    });
    expect(b.quantityKg).toBe('300');
    expect(h.movements.rows).toEqual([
      expect.objectContaining({
        type: 'Outgoing',
        quantityKg: '200',
        linkedRequestId: (await h.entity(id)).id,
      }),
    ]);
  });

  it('flags a mismatch when the agent confirms a different quantity (evidence only)', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.ready(200);
    const attempt = await h.openAttempt(id);
    await h.delivery.handover(id, 200, officer, at(D1));
    const task = await h.delivery.agentPickup(
      h.uid(1),
      attempt.id,
      { qtyKg: 180, recordedAt: at(D1).toISOString(), syncKey: 'pickup-key-1' },
      at(D1),
    );
    expect(task.agentConfirmQtyKg).toBe(180);
    const r = await h.view.detail(id);
    expect(r.pickupMismatch).toBe(true);
    expect(r.committedKg).toBe(0); // stock moved at the handover, not here
    expect(await h.position('Urea Fertilizer', at(D1))).toMatchObject({
      onHand: 300,
    });
  });

  it('goes Out for delivery when the agent starts his route', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.ready(200);
    await h.delivery.handover(id, 200, officer, at(D1));
    await h.self.startShift(h.uid(1), at(D1));
    expect((await h.entity(id)).status).toBe('Out for delivery');
  });

  it('is already Out for delivery when handed over after the route started', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.ready(200);
    await h.self.startShift(h.uid(1), at(D1));
    await h.delivery.handover(id, 200, officer, at(D1));
    expect((await h.entity(id)).status).toBe('Out for delivery');
  });
});

describe('delivery at the estate', () => {
  it('needs the owner’s name and confirmation, and is applied once per sync key', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.ready(200);
    const attempt = await h.openAttempt(id);
    await h.delivery.handover(id, 200, officer, at(D1));
    await expect(
      h.delivery.agentDelivered(
        h.uid(1),
        attempt.id,
        {
          deliveredQtyKg: 200,
          ownerName: 'K. Perera',
          ownerConfirmed: false,
          photo: { takenAt: at(D1).toISOString() },
          recordedAt: at(D1).toISOString(),
          syncKey: 'k-unconfirmed',
        },
        at(D1),
      ),
    ).rejects.toThrow(/confirm receipt/);

    // offline: recorded at 09:30 on the phone, synced in the evening — twice
    const evening = new Date(`${D1}T13:00:00.000Z`);
    await h.delivered(1, attempt.id, 200, at(D1), { syncKey: 'k-offline-1' });
    await h.delivery.agentDelivered(
      h.uid(1),
      attempt.id,
      {
        deliveredQtyKg: 200,
        ownerName: 'K. Perera',
        ownerConfirmed: true,
        photo: { takenAt: at(D1).toISOString() },
        recordedAt: at(D1).toISOString(),
        syncKey: 'k-offline-1',
      },
      evening,
    );
    expect(h.charges.rows).toHaveLength(1);
    const r = await h.view.detail(id);
    expect(r.status).toBe('Delivered');
    expect(r.attempts[0]).toMatchObject({
      ownerName: 'K. Perera',
      ownerConfirmedAt: at(D1).toISOString(),
      recordedAt: at(D1).toISOString(),
      photos: [
        expect.objectContaining({
          label: 'Delivery photo',
          takenBy: 'R. Senanayake',
        }),
      ],
    });
    expect(r.timeline.at(-1)).toMatchObject({
      action: 'Delivered — owner confirmed',
      deviceAt: at(D1).toISOString(),
    });
  });
});

describe('4–5. failure, check-in and redelivery', () => {
  it('a failed delivery stays committed to the owner after check-in', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.ready(200);
    const attempt = await h.openAttempt(id);
    await h.delivery.handover(id, 200, officer, at(D1));
    await h.failed(1, attempt.id, at(D1));
    expect((await h.entity(id)).status).toBe('Failed');

    await expect(h.delivery.checkIn(id, 150, officer, at(D1))).rejects.toThrow(
      /bring back 200 kg/,
    );
    const res = await h.delivery.checkIn(id, 200, officer, at(D1));

    expect(res).toMatchObject({
      status: 'Rescheduled',
      committedKg: 200,
      attemptLabel: 'Attempt 2 of 3',
    });
    expect(res.attempt).toMatchObject({
      attemptNo: 2,
      scheduledDate: D2,
      pinned: false,
    });
    expect(await h.position('Urea Fertilizer', at(D1))).toMatchObject({
      onHand: 500,
      committed: 200,
      available: 300,
    });
    const failedNotice = h.notices.rows.find((n) => n.kind === 'failed')!;
    expect(failedNotice.payload).toMatchObject({
      reason: 'Owner not available',
      date: D1,
      newDate: D2,
    });
    expect(res.timeline.map((e) => e.toStatus)).toEqual(
      expect.arrayContaining(['Failed', 'Returned to factory', 'Rescheduled']),
    );
  });

  it('the 3rd failure moves to Needs review; retry starts a new cycle', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.ready(200);
    for (const day of [D1, D2, D3]) {
      const attempt = await h.openAttempt(id);
      expect(attempt.scheduledDate).toBe(day);
      await h.delivery.handover(id, 200, officer, at(day));
      await h.failed(1, attempt.id, at(day));
      await h.delivery.checkIn(id, 200, officer, at(day));
    }
    const review = await h.view.detail(id);
    expect(review).toMatchObject({
      status: 'Needs review',
      committedKg: 200,
      attemptLabel: null,
    });
    expect(
      h.notices.rows.filter((n) => n.kind === 'failed').at(-1)!.payload.newDate,
    ).toBeNull();

    const retried = await h.delivery.retry(id, undefined, officer, at(D3));
    expect(retried).toMatchObject({
      status: 'Rescheduled',
      attemptLabel: 'Attempt 1 of 3',
    });
    expect(retried.attempt).toMatchObject({
      attemptNo: 4,
      scheduledDate: '2026-10-13',
    });
  });
});

describe('6. cancel', () => {
  it('releases the committed stock and tells the owner', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.ready(200);
    expect(await h.position()).toMatchObject({ available: 300 });
    await expect(h.requestService.cancel(id, '', officer, NOW)).rejects.toThrow(
      BadRequestException,
    );
    const res = await h.requestService.cancel(
      id,
      'Owner sold the estate',
      officer,
      NOW,
    );
    expect(res).toMatchObject({ status: 'Cancelled', committedKg: 0 });
    expect(res.attempt?.cancelled).toBe(true);
    expect(await h.position()).toMatchObject({ committed: 0, available: 500 });
    const last = h.notices.rows.at(-1)!;
    expect(last.kind).toBe('cancelled');
    expect(last.payload.reason).toBe('Owner sold the estate');
  });

  it('can’t cancel what is with an agent', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.ready(200);
    await h.delivery.handover(id, 200, officer, at(D1));
    await expect(
      h.requestService.cancel(id, 'x', officer, at(D1)),
    ).rejects.toThrow(/agent has this fertilizer/);
  });
});

describe('7–8. price snapshot and amount owed', () => {
  it('the price is fixed at approval — a later price change doesn’t touch it', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.ready(200);
    await h.itemPrices.set(
      {
        item: 'Urea Fertilizer',
        unit: 'kg',
        pricePerUnit: 120,
        effectiveDate: TODAY,
        reason: 'Supplier increase',
      },
      admin,
      NOW,
    );
    expect(
      (await h.requestService.currentPrice('Urea Fertilizer', TODAY, 1))
        ?.ratePerKg,
    ).toBe('120');

    await h.delivery.handover(id, 200, officer, at(D1));
    const attempt = await h.openAttempt(id);
    await h.delivered(1, attempt.id, 200, at(D1));
    const r = await h.view.detail(id);
    expect(r.ratePerKg).toBe(90);
    expect(r.charges).toEqual([
      expect.objectContaining({ ratePerKg: 90, totalRs: 18_000 }),
    ]);
  });

  it('only an Administrator sets prices, never in the past', async () => {
    const h = scenario();
    await expect(
      h.itemPrices.set(
        {
          item: 'Urea Fertilizer',
          unit: 'kg',
          pricePerUnit: 95,
          effectiveDate: D1,
          reason: 'x y z',
        },
        officer,
        NOW,
      ),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      h.itemPrices.set(
        {
          item: 'Urea Fertilizer',
          unit: 'kg',
          pricePerUnit: 95,
          effectiveDate: '2026-10-01',
          reason: 'x y z',
        },
        admin,
        NOW,
      ),
    ).rejects.toThrow(/past/);
  });

  it('a price per bag becomes a per-kg price; identical versions are refused; a scheduled one can be cancelled and never applies', async () => {
    const h = scenario();
    const list = await h.itemPrices.set(
      {
        item: 'Urea Fertilizer',
        unit: 'bag',
        bagSizeKg: 50,
        pricePerUnit: 4750,
        effectiveDate: D1,
        reason: 'Sold by the bag',
      },
      admin,
      NOW,
    );
    const v = list.find((p) => p.effectiveDate === D1)!;
    expect(v).toMatchObject({
      unit: 'bag',
      bagSizeKg: 50,
      pricePerUnit: 4750,
      ratePerKg: 95,
      status: 'scheduled',
    });
    await expect(
      h.itemPrices.set(
        {
          item: 'Urea Fertilizer',
          unit: 'bag',
          bagSizeKg: 50,
          pricePerUnit: 4750,
          effectiveDate: '2026-12-01',
          reason: 'again',
        },
        admin,
        NOW,
      ),
    ).rejects.toThrow(/same as the price for Urea Fertilizer/);
    await h.itemPrices.cancel(v.id, 'Supplier withdrew', admin, NOW);
    // the cancelled version never takes over: approval on D1 still snapshots Rs 90/kg
    expect(
      (await h.requestService.currentPrice('Urea Fertilizer', D1, 1))
        ?.ratePerKg,
    ).toBe('90.00');
    expect(h.audit.write).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'Cancelled scheduled item price' }),
    );
  });

  it('purchase cost per kg comes from costed stock-ins of the last 90 days', async () => {
    const h = scenario();
    const b = h.batch({ qty: 500, expiry: '2027-01-01' });
    h.movements.seed(
      {
        id: 901,
        batchId: b.id,
        factoryId: 1,
        type: 'Incoming',
        quantityKg: '100',
        movementDate: TODAY,
        unitCost: '80',
      } as never,
      {
        id: 902,
        batchId: b.id,
        factoryId: 1,
        type: 'Incoming',
        quantityKg: '300',
        movementDate: TODAY,
        unitCost: '100',
      } as never,
      {
        id: 903,
        batchId: b.id,
        factoryId: 1,
        type: 'Incoming',
        quantityKg: '50',
        movementDate: TODAY,
        unitCost: null,
      } as never,
    );
    const costs = await h.itemPrices.purchaseCosts(1, NOW);
    expect(costs.find((c) => c.item === 'Urea Fertilizer')).toMatchObject({
      avgCostPerKg: 95,
      stockIns: 2,
    });
  });

  it('amount owed uses the delivered quantity (partial approval, then partial delivery)', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.request(400, { method: 'cash' });
    await h.requestService.decide(
      id,
      { decision: 'approve', approvedQtyKg: 300, reason: 'Limited stock' },
      officer,
      NOW,
    );
    await h.delivery.markReady(id, officer, NOW);
    await h.delivery.handover(id, 300, officer, at(D1));
    const attempt = await h.openAttempt(id);
    await expect(h.delivered(1, attempt.id, 250, at(D1))).rejects.toThrow(
      /Why the rest/,
    );
    await h.delivered(1, attempt.id, 250, at(D1), {
      shortfallReason: 'Owner has no storage for more',
    });

    let r = await h.view.detail(id);
    expect(r).toMatchObject({
      status: 'Partially delivered',
      deliveredQtyKg: 250,
    });
    expect(r.payment).toMatchObject({
      method: 'cash',
      amountOwedRs: 22_500,
      outstandingRs: 22_500,
      status: 'Unpaid',
    });
    expect(
      h.notices.rows.find((n) => n.kind === 'delivered')!.payload,
    ).toMatchObject({ qtyKg: 250, amountRs: 22_500 });

    // the 50 kg shortfall comes back and stays committed for redelivery…
    r = await h.delivery.checkIn(id, 50, officer, at(D1));
    expect(r).toMatchObject({ status: 'Rescheduled', committedKg: 50 });
    // …until the officer releases it because the owner refused it
    r = await h.delivery.releaseShortfall(
      id,
      'Owner refused the rest',
      officer,
      at(D1),
    );
    expect(r).toMatchObject({
      status: 'Delivered',
      committedKg: 0,
      deliveredQtyKg: 250,
    });
    expect(r.payment.amountOwedRs).toBe(22_500);
  });

  it('cash / bank payments reduce the outstanding balance', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.ready(100, { method: 'bank' });
    await h.delivery.handover(id, 100, officer, at(D1));
    await h.delivered(1, (await h.openAttempt(id)).id, 100, at(D1));
    await expect(
      h.requestService.recordPayment(
        id,
        { amount: 5000, paidOn: D1, method: 'bank' },
        officer,
        at(D1),
      ),
    ).rejects.toThrow(/reference/);
    await expect(
      h.requestService.recordPayment(
        id,
        { amount: 9001, paidOn: D1, method: 'cash' },
        officer,
        at(D1),
      ),
    ).rejects.toThrow(/Only Rs. 9000/);
    let r = await h.requestService.recordPayment(
      id,
      { amount: 4000, paidOn: D1, method: 'bank', reference: 'BOC-7781' },
      officer,
      at(D1),
    );
    expect(r.payment).toMatchObject({
      paidRs: 4000,
      outstandingRs: 5000,
      status: 'Part paid',
    });
    r = await h.requestService.recordPayment(
      id,
      { amount: 5000, paidOn: D1, method: 'cash' },
      officer,
      at(D1),
    );
    expect(r.payment).toMatchObject({ outstandingRs: 0, status: 'Paid' });
  });

  it('the charge takes the method chosen before pickup', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.ready(100);
    const r = await h.requestService.setPaymentMethod(id, 'cash', officer, NOW);
    expect(r.payment.method).toBe('cash');
    await h.delivery.handover(id, 100, officer, at(D1));
    await h.delivered(1, (await h.openAttempt(id)).id, 100, at(D1));
    expect(h.charges.rows[0].paymentMethod).toBe('cash');
  });
});

describe('decision 4: the payment method locks at pickup', () => {
  const AFTER_PICKUP = /can't be changed after pickup/;
  const CHARGED = /already delivered and charged/;
  const methodChanges = (h: ReturnType<typeof scenario>) =>
    (
      h.audit.write.mock.calls as Array<
        [unknown, { action: string; before?: unknown; after?: unknown }]
      >
    ).filter(
      ([, input]) => input.action === 'Changed fertilizer payment method',
    );

  it('the rule: open before pickup, locked from pickup on, and once anything was delivered or charged', () => {
    const open = [
      'Requested',
      'Awaiting manager approval',
      'Approved',
      'Partially approved',
      'Ready for dispatch',
      'Returned to factory',
      'Rescheduled',
      'Needs review',
    ] as const;
    for (const status of open) {
      expect(
        paymentMethodLockReason({ status, deliveredQtyKg: '0' }, 0),
      ).toBeNull();
    }
    for (const status of [
      'Picked up',
      'Out for delivery',
      'Failed',
      'Partially delivered',
      'Delivered',
    ] as const) {
      expect(paymentMethodLockReason({ status, deliveredQtyKg: '0' }, 0)).toBe(
        PAYMENT_LOCKED_AFTER_PICKUP,
      );
    }
    for (const status of ['Rejected', 'Cancelled'] as const) {
      expect(
        paymentMethodLockReason({ status, deliveredQtyKg: '0' }, 0),
      ).toMatch(/can't change once a request is/);
    }
    // partly delivered, the rest back in the store: one request, one method
    expect(
      paymentMethodLockReason(
        { status: 'Rescheduled', deliveredQtyKg: '250' },
        0,
      ),
    ).toBe(PAYMENT_LOCKED_CHARGED);
    expect(
      paymentMethodLockReason(
        { status: 'Rescheduled', deliveredQtyKg: '0' },
        1,
      ),
    ).toBe(PAYMENT_LOCKED_CHARGED);
  });

  it('before pickup: the change is saved, written to the audit log, and the owner hears old and new', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.ready(100);
    expect((await h.view.detail(id)).paymentMethodLock).toBeNull();
    const r = await h.requestService.setPaymentMethod(id, 'cash', officer, NOW);
    expect(r.payment.method).toBe('cash');
    expect(r.timeline.at(-1)).toMatchObject({
      action: 'Payment method changed',
    });
    expect(methodChanges(h)).toHaveLength(1);
    expect(methodChanges(h)[0][1]).toMatchObject({
      before: { paymentMethod: 'deduct' },
      after: { paymentMethod: 'cash' },
    });
    expect(h.inbox.rows).toHaveLength(1);
    expect(h.inbox.rows[0]).toMatchObject({
      userId: 501,
      type: 'fertilizer_update',
      title: 'Fertilizer payment method changed',
    });
    expect(h.inbox.rows[0].body).toContain('Deduct from tea payment → Cash');
    // the same method again changes nothing and tells nobody
    await h.requestService.setPaymentMethod(id, 'cash', officer, NOW);
    expect(methodChanges(h)).toHaveLength(1);
    expect(h.inbox.rows).toHaveLength(1);
  });

  it('after pickup: refused with the reason, nothing written, and the detail shows the reason', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.ready(100);
    await h.delivery.handover(id, 100, officer, at(D1));
    await expect(
      h.requestService.setPaymentMethod(id, 'cash', officer, at(D1)),
    ).rejects.toThrow(AFTER_PICKUP);
    await expect(
      h.requestService.setPaymentMethod(id, 'cash', officer, at(D1)),
    ).rejects.toBeInstanceOf(ConflictException);
    const r = await h.view.detail(id);
    expect(r.payment.method).toBe('deduct');
    expect(r.paymentMethodLock).toBe(PAYMENT_LOCKED_AFTER_PICKUP);
    expect(methodChanges(h)).toHaveLength(0);
    expect(h.inbox.rows).toHaveLength(0);
  });

  it('failed and checked back into the store: the method may change again', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.ready(200);
    const attempt = await h.openAttempt(id);
    await h.delivery.handover(id, 200, officer, at(D1));
    await h.failed(1, attempt.id, at(D1));
    await expect(
      h.requestService.setPaymentMethod(id, 'bank', officer, at(D1)),
    ).rejects.toThrow(AFTER_PICKUP);
    await h.delivery.checkIn(id, 200, officer, at(D1));
    expect((await h.entity(id)).status).toBe('Rescheduled');
    const r = await h.requestService.setPaymentMethod(
      id,
      'bank',
      officer,
      at(D1),
    );
    expect(r.payment.method).toBe('bank');
    expect(r.paymentMethodLock).toBeNull();
  });

  it('partly delivered, the rest returned and rescheduled: still locked, one request keeps one method', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.ready(300);
    await h.delivery.handover(id, 300, officer, at(D1));
    await h.delivered(1, (await h.openAttempt(id)).id, 250, at(D1), {
      shortfallReason: 'Owner has no storage for more',
    });
    await h.delivery.checkIn(id, 50, officer, at(D1));
    expect((await h.entity(id)).status).toBe('Rescheduled');
    await expect(
      h.requestService.setPaymentMethod(id, 'cash', officer, at(D1)),
    ).rejects.toThrow(CHARGED);
    const r = await h.view.detail(id);
    expect(r.paymentMethodLock).toBe(PAYMENT_LOCKED_CHARGED);
    expect(new Set(h.charges.rows.map((c) => c.paymentMethod))).toEqual(
      new Set(['deduct']),
    );
  });

  it('the pickup lands between the early check and the lock: the check inside the lock refuses the change', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.ready(100);
    const view: FertilizerViewService = h.view;
    const stale = await view.findOwned(id, 1); // still "Ready for dispatch"
    jest.spyOn(view, 'findOwned').mockImplementationOnce(async () => {
      await h.delivery.handover(id, 100, officer, at(D1));
      return stale;
    });
    await expect(
      h.requestService.setPaymentMethod(id, 'cash', officer, at(D1)),
    ).rejects.toThrow(AFTER_PICKUP);
    const final = await h.entity(id);
    expect(final).toMatchObject({
      status: 'Picked up',
      paymentMethod: 'deduct',
    });
    expect(methodChanges(h)).toHaveLength(0);
    expect(h.inbox.rows).toHaveLength(0);
  });

  for (const order of [
    'pickup first in the list',
    'change first in the list',
  ]) {
    it(`a change and a pickup at the same moment (${order}): never a change after pickup, never a lost change`, async () => {
      const h = scenario();
      h.batch({ qty: 500, expiry: '2027-01-01' });
      const id = await h.ready(100);
      const pickup = () =>
        h.delivery.handover(id, 100, officer, at(D1)).then(() => 'pickup');
      const change = () =>
        h.requestService
          .setPaymentMethod(id, 'cash', officer, at(D1))
          .then(() => 'change');
      const calls = order.startsWith('pickup')
        ? [pickup, change]
        : [change, pickup];
      const { won, refused } = await atTheSameMoment(...calls);

      expect(won).toContain('pickup');
      const final = await h.entity(id);
      expect(final.status).toBe('Picked up');
      if (won.includes('change')) {
        // the change ran first: the pickup carried it (not overwritten by an older copy)
        expect(final.paymentMethod).toBe('cash');
        const timeline = (await h.view.detail(id)).timeline;
        expect(
          timeline.findIndex((e) => e.action === 'Payment method changed'),
        ).toBeLessThan(timeline.findIndex((e) => e.toStatus === 'Picked up'));
        expect(methodChanges(h)).toHaveLength(1);
      } else {
        expect(refused).toHaveLength(1);
        expect(String((refused[0] as Error).message)).toMatch(AFTER_PICKUP);
        expect(final.paymentMethod).toBe('deduct');
        expect(methodChanges(h)).toHaveLength(0);
        expect(h.inbox.rows).toHaveLength(0);
      }
    });
  }
});

describe('order, timeline and the agent’s stops', () => {
  it('one order creates one request per item, sharing an order reference', async () => {
    const h = scenario();
    const res = await h.requestService.createRequests(
      {
        estateId: 'EST-0001',
        items: [
          { item: 'Urea Fertilizer', quantityKg: 200 },
          { item: 'Dolomite', quantityKg: 100 },
        ],
        paymentMethod: 'cash',
        reason: 'Phoned in',
      },
      'web',
      officer,
      NOW,
    );
    expect(res.requests).toHaveLength(2);
    expect(new Set(res.requests.map((r) => r.orderRef))).toEqual(
      new Set([res.orderRef]),
    );
    expect(res.requests[0]).toMatchObject({
      routeName: 'Route 1',
      status: 'Requested',
    });
    expect(res.requests[0].payment).toMatchObject({
      method: 'cash',
      status: 'Not due',
    });
    await expect(
      h.requestService.createRequests(
        {
          estateId: 1,
          items: [{ item: 'Urea Fertilizer', quantityKg: 1 }],
          paymentMethod: 'cash',
        },
        'web',
        manager,
        NOW,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('puts fertilizer on the agent’s stop list, even at an estate with no tea pickup that day', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.ready(200); // Green Valley (estate 1) on Route 1, D1
    const stops = await h.self.myStops(h.uid(1), at(D1));
    expect(stops.stops).toEqual([
      expect.objectContaining({
        estateId: 1,
        hasTeaPickup: false,
        estateWeightKg: null,
        fertilizer: [
          expect.objectContaining({
            requestId: id,
            stage: 'awaiting_handover',
            qtyKg: 200,
          }),
        ],
      }),
    ]);
  });

  it('records who did what, when and why', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.ready(200);
    const r = await h.view.detail(id);
    expect(r.timeline.map((e) => [e.actor, e.toStatus])).toEqual([
      ['S. Fernando', 'Requested'],
      ['S. Fernando', 'Approved'],
      ['S. Fernando', 'Ready for dispatch'],
    ]);
    expect(h.audit.write).toHaveBeenCalledWith(
      officer,
      expect.objectContaining({
        action: 'Approved fertilizer request',
        module: 'Fertilizer',
      }),
      expect.anything(), // the decision's transaction (fail-closed)
    );
  });
});

describe('owner notices', () => {
  it('are stored for the owner — "Stored, not delivered" without a device, "Sent" with one', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.ready(200);
    expect(await h.notificationService.sweep(NOW)).toBe(2);
    expect(h.notifier.deliverToUser).toHaveBeenCalledWith(
      501,
      expect.objectContaining({
        type: 'fertilizer_approval',
        title: 'Fertilizer approved: Urea Fertilizer',
      }),
    );
    expect((await h.view.detail(id)).noticeStatus).toBe(
      'Stored, not delivered',
    );

    h.tokens.seed({
      token: 'ExponentPushToken[x]',
      userId: 501,
      platform: 'android',
    } as never);
    await h.requestService.cancel(id, 'Owner changed his mind', officer, NOW);
    await h.notificationService.sweep(NOW);
    expect((await h.view.detail(id)).noticeStatus).toBe('Sent');
    expect(await h.notificationService.sweep(NOW)).toBe(0); // nothing sent twice
  });
});

describe('pure rules', () => {
  it('the status machine refuses illegal moves', () => {
    expect(() => assertTransition('Delivered', 'Cancelled')).toThrow(
      ConflictException,
    );
    expect(() => assertTransition('Picked up', 'Cancelled')).toThrow(
      ConflictException,
    );
    expect(() =>
      assertTransition('Failed', 'Returned to factory'),
    ).not.toThrow();
  });

  it('labels the attempt within the current cycle', () => {
    expect(attemptLabel('Ready for dispatch', 0, 3)).toBe('Attempt 1 of 3');
    expect(attemptLabel('Failed', 2, 3)).toBe('Attempt 2 of 3');
    expect(attemptLabel('Rescheduled', 2, 3)).toBe('Attempt 3 of 3');
    expect(attemptLabel('Delivered', 1, 3)).toBeNull();
  });

  it('outstanding = charges − settlement recoveries − cash/bank payments', () => {
    expect(
      fertilizerOutstanding(
        [
          { totalCharge: '9000', settlementId: null },
          { totalCharge: '3000', settlementId: 'SET-2026-07-001' },
        ],
        [{ amount: '2500' }],
      ),
    ).toEqual({
      chargedRs: 12_000,
      recoveredRs: 3000,
      paidRs: 2500,
      outstandingRs: 6500,
    });
    expect(
      paymentStatus('deduct', {
        amountOwedRs: 9000,
        recoveredRs: 0,
        paidRs: 0,
      }),
    ).toBe('Pending deduction');
    expect(
      paymentStatus('deduct', {
        amountOwedRs: 9000,
        recoveredRs: 9000,
        paidRs: 0,
      }),
    ).toBe('Deducted');
    expect(
      paymentStatus('cash', { amountOwedRs: 0, recoveredRs: 0, paidRs: 0 }),
    ).toBe('Not due');
  });

  it('FEFO takes the earliest-expiring live batch first and never more than is free', () => {
    const b = (id: number, qty: number, expiry: string) =>
      ({
        id,
        quantityKg: String(qty),
        expiryDate: expiry,
        discarded: false,
      }) as never;
    const batches = [
      b(1, 100, '2027-02-01'),
      b(2, 100, '2026-12-01'),
      b(3, 100, '2026-09-01'),
    ];
    expect(planFefo(batches, new Map([[2, 40]]), 120, TODAY)).toEqual([
      { batchId: 2, take: 60 },
      { batchId: 1, take: 60 },
    ]);
    expect(planFefo(batches, new Map(), 250, TODAY)).toBeNull(); // batch 3 is expired
  });
});

describe("the agent app and another factory's fertilizer (F3)", () => {
  it("another factory's delivery is 404, before and after its handover, and nothing changes", async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.ready(200);
    const attempt = await h.openAttempt(id);
    // agent 5 works for another factory
    h.agentRows.rows.find((a) => a.id === 5)!.factoryId = 2;
    const pickup = () =>
      h.delivery.agentPickup(
        h.uid(5),
        attempt.id,
        { qtyKg: 200, recordedAt: at(D1).toISOString(), syncKey: 'other-f-1' },
        at(D1),
      );
    // not "the factory hasn't recorded the handover yet" (409), which would reveal the delivery
    await expect(pickup()).rejects.toThrow(NotFoundException);
    await h.delivery.handover(id, 200, officer, at(D1));
    await expect(pickup()).rejects.toThrow(NotFoundException);
    await expect(h.failed(5, attempt.id, at(D1))).rejects.toThrow(
      NotFoundException,
    );
    expect((await h.openAttempt(id)).agentConfirmQtyKg).toBeNull();
  });
});

describe('fertilizer money is separated by factory (F4)', () => {
  const officerB = { ...officer, sub: 200, factoryId: 2 };
  const managerB = { ...manager, sub: 201, factoryId: 2 };

  /** A delivered bank-paid request owing Rs. 9,000. */
  async function owing() {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.ready(100, { method: 'bank' });
    await h.delivery.handover(id, 100, officer, at(D1));
    await h.delivered(1, (await h.openAttempt(id)).id, 100, at(D1));
    return { h, id };
  }

  it("another factory's payment is 404, and no payment row is written", async () => {
    const { h, id } = await owing();
    await expect(
      h.requestService.recordPayment(
        id,
        { amount: 1000, paidOn: D1, method: 'cash' },
        officerB,
        at(D1),
      ),
    ).rejects.toThrow(new NotFoundException(`No fertilizer request "${id}".`));
    expect(h.payments.rows).toEqual([]);
  });

  it('two payments at the same moment can’t together pay more than is owed', async () => {
    const { h, id } = await owing();
    const pay = (amount: number) => () =>
      h.requestService.recordPayment(
        id,
        { amount, paidOn: D1, method: 'cash' },
        officer,
        at(D1),
      );
    const { won, refused } = await atTheSameMoment(pay(6000), pay(6000));
    expect(won).toHaveLength(1);
    expect(refused).toEqual([
      expect.objectContaining({ message: 'Only Rs. 3000 is outstanding.' }),
    ]);
    expect(h.payments.rows).toHaveLength(1);
    expect(h.payments.rows[0].factoryId).toBe(1);
  });

  it("another factory's payment-method change is 404, and the method stays", async () => {
    const h = scenario();
    const id = await h.request(50);
    await expect(
      h.requestService.setPaymentMethod(id, 'cash', officerB, NOW),
    ).rejects.toThrow(new NotFoundException(`No fertilizer request "${id}".`));
    expect(h.requests.rows[0].paymentMethod).toBe('deduct');
  });

  it("another factory's Manager gets 404 on the sign-off: still waiting, the stock still committed", async () => {
    const h = scenario();
    h.batch({ qty: 1000, expiry: '2027-01-01' });
    const id = await h.request(600);
    await h.requestService.decide(id, { decision: 'approve' }, officer, NOW);
    for (const decision of ['approve', 'reject'] as const) {
      await expect(
        h.requestService.managerDecide(
          id,
          { decision, reason: 'not ours' },
          managerB,
          NOW,
        ),
      ).rejects.toThrow(
        new NotFoundException(`No fertilizer request "${id}".`),
      );
    }
    const detail = await h.view.detail(h.requests.rows[0].id);
    expect(detail).toMatchObject({
      status: 'Awaiting manager approval',
      committedKg: 600,
    });
  });
});
