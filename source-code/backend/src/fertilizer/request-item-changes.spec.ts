import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { DbRequestStatus } from './fertilizer-map';
import type { SupplyItemEntity } from './supply-item.entity';
import {
  admin,
  at,
  buildFertilizerHarness,
  manager,
  NOW,
  officer,
} from './testing/fertilizer-harness';

/**
 * #192 PR 2 — what happens when an item changes between a request and its approval: it is
 * deactivated on the Items page, or its price changes. Over the in-memory harness: factory 1 has
 * Urea Fertilizer at Rs. 90 from 2026-01-01, Dolomite (no price) and Rice (Beneficiary, no price);
 * factory 2 has the same names on its own list. NOW is 2026-10-09.
 */
function scenario() {
  const h = buildFertilizerHarness();
  h.permanent(1, 1);
  h.permanent(2, 2);
  return h;
}
type H = ReturnType<typeof scenario>;

const itemOf = (h: H, name: string, factoryId = 1) =>
  h.supplyItems.rows.find(
    (i) => i.factoryId === factoryId && i.name === name,
  ) as SupplyItemEntity;

/** Deactivate through the Items page's own service call, like the Officer would. */
const deactivate = (h: H, name: string) =>
  h.supplyItemService.update(itemOf(h, name).id, { active: false }, officer);

const logOne = async (h: H, item: string, quantityKg: number) =>
  (
    await h.requestService.createRequests(
      { estateId: 1, items: [{ item, quantityKg }], paymentMethod: 'deduct' },
      'web',
      officer,
      NOW,
    )
  ).requests[0].id;

const approve = (h: H, id: string, now = NOW) =>
  h.requestService.decide(id, { decision: 'approve' }, officer, now);

/** An Administrator's new Urea price from `effectiveDate` (set on NOW, so never in the past). */
const newUreaPrice = (h: H, pricePerUnit: number, effectiveDate: string) =>
  h.itemPrices.set(
    {
      item: 'Urea Fertilizer',
      unit: 'kg',
      pricePerUnit,
      effectiveDate,
      reason: 'Supplier change',
    },
    admin,
    NOW,
  );

/** Ready → handover → pickup → delivered, all of `kg`, on the attempt's own day. */
async function deliverApproved(h: H, id: string, kg: number) {
  await h.delivery.markReady(id, officer, NOW);
  const attempt = await h.openAttempt(id);
  const day = at(attempt.scheduledDate);
  await h.delivery.handover(id, kg, officer, day);
  await h.delivery.agentPickup(
    h.uid(1),
    attempt.id,
    { qtyKg: kg, recordedAt: day.toISOString(), syncKey: `pickup-${id}` },
    day,
  );
  await h.delivered(1, attempt.id, kg, day);
}

/**
 * Runs `change` once, when the approval takes its row lock: the locked read only happens inside the
 * approval's transaction, so everything read before it (the request, its price, its kind) saw the
 * item unchanged.
 */
function onRowLock(h: { requests: unknown }, change: () => void): void {
  const repo = h.requests as {
    findOne: (opts: { lock?: unknown }) => Promise<unknown>;
  };
  const original = repo.findOne.bind(repo) as typeof repo.findOne;
  let done = false;
  repo.findOne = (opts) => {
    if (opts.lock && !done) {
      done = true;
      change();
    }
    return original(opts);
  };
}

const DEACTIVATED = (name: string) =>
  `${name} was deactivated on the Items page after this request was made. Reactivate it to approve, or reject the request.`;

describe('1. an item deactivated after the request: approval is refused, rejecting still works', () => {
  it('the Officer gets a clear 409; nothing is committed and the request still waits', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-06-30' });
    const id = await logOne(h, 'Urea Fertilizer', 200);
    await deactivate(h, 'Urea Fertilizer');

    await expect(approve(h, id)).rejects.toThrow(
      new ConflictException(DEACTIVATED('Urea Fertilizer')),
    );
    const row = await h.entity(id);
    expect(row).toMatchObject({
      status: 'Requested',
      approvedQtyKg: null,
      ratePerKg: null,
      priceId: null,
    });
    expect(h.allocations.rows).toHaveLength(0);
    expect((await h.view.detail(id)).itemActive).toBe(false);

    const rejected = await h.requestService.decide(
      id,
      { decision: 'reject', reason: 'The factory stopped this item' },
      officer,
      NOW,
    );
    expect(rejected.status).toBe('Rejected');
  });

  it('a free beneficiary item is refused the same way (No charge is no way around it)', async () => {
    const h = scenario();
    h.batch({
      item: 'Rice',
      category: 'Beneficiary',
      qty: 500,
      expiry: '2027-06-30',
    });
    const id = await logOne(h, 'Rice', 50);
    await deactivate(h, 'Rice');
    await expect(approve(h, id)).rejects.toThrow(DEACTIVATED('Rice'));
    expect((await h.entity(id)).ratePerKg).toBeNull();
  });

  it('is checked inside the approval transaction: a deactivation while the page was open is caught', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-06-30' });
    const id = await logOne(h, 'Urea Fertilizer', 200);
    onRowLock(h, () => {
      itemOf(h, 'Urea Fertilizer').active = false;
    });

    await expect(approve(h, id)).rejects.toThrow(ConflictException);
    expect((await h.entity(id)).status).toBe('Requested');
    expect(h.allocations.rows).toHaveLength(0);
  });

  it('another factory deactivating the same name changes nothing here', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-06-30' });
    const id = await logOne(h, 'Urea Fertilizer', 200);
    itemOf(h, 'Urea Fertilizer', 2).active = false;
    expect((await approve(h, id)).status).toBe('Approved');
  });

  it("the Factory Manager's second step isn't blocked: the Officer's approval already committed the stock and fixed the price", async () => {
    const h = scenario();
    h.batch({ qty: 1000, expiry: '2027-06-30' });
    const id = await logOne(h, 'Urea Fertilizer', 600);
    expect((await approve(h, id)).status).toBe('Awaiting manager approval');
    await deactivate(h, 'Urea Fertilizer');
    const done = await h.requestService.managerDecide(
      id,
      { decision: 'approve' },
      manager,
      NOW,
    );
    expect(done).toMatchObject({ status: 'Approved', ratePerKg: 90 });
  });
});

describe('2. approved before the deactivation: handed over and delivered as normal, at the approved price', () => {
  it('a priced item is charged at the rate fixed at approval, not a newer price', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-06-30' });
    const id = await logOne(h, 'Urea Fertilizer', 200);
    await approve(h, id);
    await newUreaPrice(h, 120, '2026-10-09');
    await deactivate(h, 'Urea Fertilizer');

    await deliverApproved(h, id, 200);
    const detail = await h.view.detail(id);
    expect(detail).toMatchObject({
      status: 'Delivered',
      ratePerKg: 90,
      itemActive: false,
    });
    expect(h.charges.rows).toEqual([
      expect.objectContaining({ ratePerKg: '90', totalCharge: '18000' }),
    ]);
  });

  it('a free beneficiary item is delivered with no charge', async () => {
    const h = scenario();
    h.batch({
      item: 'Rice',
      category: 'Beneficiary',
      qty: 500,
      expiry: '2027-06-30',
    });
    const id = await logOne(h, 'Rice', 50);
    await approve(h, id);
    await deactivate(h, 'Rice');

    await deliverApproved(h, id, 50);
    expect(await h.view.detail(id)).toMatchObject({
      status: 'Delivered',
      noCharge: true,
    });
    expect(h.charges.rows).toHaveLength(0);
  });
});

describe('3. the price changes between the request and the approval: approval fixes the price in force that day', () => {
  it('a rise after the request is what gets fixed and charged', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-06-30' });
    const id = await logOne(h, 'Urea Fertilizer', 200);
    await newUreaPrice(h, 120, '2026-10-10');

    const approved = await approve(h, id, at('2026-10-10'));
    expect(approved.ratePerKg).toBe(120);
    await deliverApproved(h, id, 200);
    expect(h.charges.rows).toEqual([
      expect.objectContaining({ ratePerKg: '120', totalCharge: '24000' }),
    ]);
  });

  it('a price scheduled after the approval day is not used', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-06-30' });
    const id = await logOne(h, 'Urea Fertilizer', 200);
    await newUreaPrice(h, 120, '2026-10-12');
    expect((await approve(h, id, at('2026-10-10'))).ratePerKg).toBe(90);
  });

  it('a cancelled scheduled price is not used', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-06-30' });
    const id = await logOne(h, 'Urea Fertilizer', 200);
    const versions = await newUreaPrice(h, 120, '2026-10-10');
    const scheduled = versions.find((v) => v.pricePerUnit === 120)!;
    await h.itemPrices.cancel(
      Number(scheduled.id),
      'Supplier withdrew it',
      admin,
      NOW,
    );
    expect((await approve(h, id, at('2026-10-11'))).ratePerKg).toBe(90);
  });

  it('a free beneficiary item the factory priced before approval is charged at that price, not "No charge"', async () => {
    const h = scenario();
    h.batch({
      item: 'Rice',
      category: 'Beneficiary',
      qty: 500,
      expiry: '2027-06-30',
    });
    const id = await logOne(h, 'Rice', 50);
    expect((await h.view.detail(id)).noCharge).toBe(true);
    await h.itemPrices.set(
      {
        item: 'Rice',
        unit: 'kg',
        pricePerUnit: 210,
        effectiveDate: '2026-10-09',
        reason: 'Now sold at cost',
      },
      admin,
      NOW,
    );

    const approved = await approve(h, id);
    expect(approved).toMatchObject({ noCharge: false, ratePerKg: 210 });
    await deliverApproved(h, id, 50);
    expect(h.charges.rows).toEqual([
      expect.objectContaining({ ratePerKg: '210', totalCharge: '10500' }),
    ]);
  });

  it("a change between the Officer's approval and the Factory Manager's keeps the Officer's fixed rate", async () => {
    const h = scenario();
    h.batch({ qty: 1000, expiry: '2027-06-30' });
    const id = await logOne(h, 'Urea Fertilizer', 600);
    await approve(h, id);
    await newUreaPrice(h, 120, '2026-10-10');
    const done = await h.requestService.managerDecide(
      id,
      { decision: 'approve' },
      manager,
      at('2026-10-10'),
    );
    expect(done).toMatchObject({ status: 'Approved', ratePerKg: 90 });
  });
});

describe('4. before deactivating: how many open requests name the item', () => {
  const setStatus = async (h: H, id: string, status: DbRequestStatus) => {
    const row = await h.entity(id);
    row.status = status;
    await h.requests.save(row);
  };

  it('counts the ones waiting for a decision and the approved ones still going out; closed ones and other factories are left out', async () => {
    const h = scenario();
    h.batch({ qty: 5000, expiry: '2027-06-30' });
    await logOne(h, 'Urea Fertilizer', 10); // waiting
    await logOne(h, 'Urea Fertilizer', 11); // waiting
    await approve(h, await logOne(h, 'Urea Fertilizer', 12)); // in progress (Approved)
    await setStatus(
      h,
      await logOne(h, 'Urea Fertilizer', 13),
      'Returned to factory',
    ); // in progress
    await setStatus(h, await logOne(h, 'Urea Fertilizer', 14), 'Delivered');
    await setStatus(h, await logOne(h, 'Urea Fertilizer', 15), 'Rejected');
    await setStatus(h, await logOne(h, 'Urea Fertilizer', 16), 'Cancelled');
    await logOne(h, 'Dolomite', 17); // another item
    // the same name requested at factory 2
    const other = await h.entity(await logOne(h, 'Urea Fertilizer', 18));
    other.factoryId = 2;
    await h.requests.save(other);

    expect(
      await h.supplyItemService.openRequests(
        itemOf(h, 'Urea Fertilizer').id,
        officer,
      ),
    ).toEqual({ item: 'Urea Fertilizer', waiting: 2, inProgress: 2 });
    expect(
      await h.supplyItemService.openRequests(itemOf(h, 'Rice').id, officer),
    ).toEqual({ item: 'Rice', waiting: 0, inProgress: 0 });
  });

  it("another factory's item is 404, and it needs the same edit rights as deactivating", async () => {
    const h = scenario();
    await expect(
      h.supplyItemService.openRequests(
        itemOf(h, 'Urea Fertilizer', 2).id,
        officer,
      ),
    ).rejects.toThrow(NotFoundException);
    await expect(
      h.supplyItemService.openRequests(
        itemOf(h, 'Urea Fertilizer').id,
        manager,
      ),
    ).rejects.toThrow(ForbiddenException);
  });
});
