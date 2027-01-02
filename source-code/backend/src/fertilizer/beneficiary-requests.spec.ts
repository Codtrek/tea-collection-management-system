import { BadRequestException, ConflictException } from '@nestjs/common';
import type { FertilizerItemPriceEntity } from './fertilizer-item-price.entity';
import type { SupplyItemEntity } from './supply-item.entity';
import {
  at,
  buildFertilizerHarness,
  NOW,
  officer,
} from './testing/fertilizer-harness';

/**
 * #192 PR 2 / #172 — beneficiary item requests through the fertilizer order flow, over the
 * in-memory harness. Factory 1 and factory 2 each have Urea Fertilizer (Rs. 90 at factory 1),
 * Dolomite (no price) and Rice (Beneficiary, no price) on their item lists.
 */
function scenario() {
  const h = buildFertilizerHarness();
  h.permanent(1, 1);
  h.permanent(2, 2);
  return h;
}

const price = (item: string, rate: string, factoryId = 1) =>
  ({
    item,
    ratePerKg: rate,
    pricePerUnit: rate,
    unit: 'kg',
    bagSizeKg: null,
    effectiveDate: '2026-01-01',
    setBy: 'seed',
    reason: 'test',
    cancelledAt: null,
    cancelledBy: null,
    cancelReason: null,
    factoryId,
  }) as FertilizerItemPriceEntity;

const logOrder = (
  h: ReturnType<typeof scenario>,
  items: { item: string; quantityKg: number }[],
) =>
  h.requestService.createRequests(
    { estateId: 1, items, paymentMethod: 'deduct' },
    'web',
    officer,
    NOW,
  );

/** Approve → ready → handover → pickup → delivered, all of `kg`. */
async function deliverAll(
  h: ReturnType<typeof scenario>,
  id: string,
  kg: number,
) {
  await h.requestService.decide(id, { decision: 'approve' }, officer, NOW);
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

describe('1. a request must name an active item of the factory that receives it', () => {
  it('an item not on the list is refused with a clear 400, and nothing is written', async () => {
    const h = scenario();
    await expect(
      logOrder(h, [{ item: 'Dhal', quantityKg: 20 }]),
    ).rejects.toThrow(
      new BadRequestException(
        "Dhal is not on this factory's item list. Add it on the Items page first (Fertilizer → Items).",
      ),
    );
    expect(h.requests.rows).toHaveLength(0);
  });

  it("another factory's item is unknown here", async () => {
    const h = scenario();
    await h.supplyItems.save({
      factoryId: 2,
      name: 'Dhal',
      kind: 'Beneficiary',
      category: 'Food',
      description: null,
      unit: 'kg',
      active: true,
      createdBy: 'test',
      createdAt: NOW,
      updatedAt: NOW,
    } as SupplyItemEntity);
    await expect(
      logOrder(h, [{ item: 'Dhal', quantityKg: 20 }]),
    ).rejects.toThrow(/not on this factory's item list/);
    expect(h.requests.rows).toHaveLength(0);
  });

  it('an inactive item is refused; the whole order is refused, not only that line', async () => {
    const h = scenario();
    const rice = h.supplyItems.rows.find(
      (i) => i.factoryId === 1 && i.name === 'Rice',
    )!;
    rice.active = false;
    await expect(
      logOrder(h, [
        { item: 'Urea Fertilizer', quantityKg: 100 },
        { item: 'Rice', quantityKg: 20 },
      ]),
    ).rejects.toThrow(/Rice is inactive, so it can't be requested/);
    expect(h.requests.rows).toHaveLength(0);
  });

  it('is saved under the exact name; "Rice" and "rice " on one order are the same item', async () => {
    const h = scenario();
    const { requests } = await logOrder(h, [
      { item: ' rice ', quantityKg: 20 },
    ]);
    expect(requests[0].item).toBe('Rice');
    expect(h.requests.rows[0].item).toBe('Rice');
    await expect(
      logOrder(h, [
        { item: 'Rice', quantityKg: 20 },
        { item: 'rice ', quantityKg: 5 },
      ]),
    ).rejects.toThrow('Each item can appear only once in an order.');
  });
});

describe('2. approval: a free beneficiary item is "No charge", fertilizer still needs a price', () => {
  it('Rice with no price is approved at rate 0 with no price version, and the timeline says so', async () => {
    const h = scenario();
    h.batch({
      item: 'Rice',
      category: 'Beneficiary',
      qty: 500,
      expiry: '2027-06-30',
    });
    const { requests } = await logOrder(h, [{ item: 'Rice', quantityKg: 50 }]);
    expect(requests[0]).toMatchObject({ kind: 'Beneficiary', noCharge: true });
    const done = await h.requestService.decide(
      requests[0].id,
      { decision: 'approve' },
      officer,
      NOW,
    );
    const row = await h.entity(requests[0].id);
    expect(row.ratePerKg).toBe('0.00');
    expect(row.priceId).toBeNull();
    expect(done).toMatchObject({
      status: 'Approved',
      noCharge: true,
      ratePerKg: 0,
    });
    expect(done.timeline.map((e) => e.note).join(' ')).toMatch(/No charge/);
  });

  it('a fertilizer item with no price is still refused (409)', async () => {
    const h = scenario();
    h.batch({ item: 'Dolomite', qty: 500, expiry: '2027-06-30' });
    const { requests } = await logOrder(h, [
      { item: 'Dolomite', quantityKg: 50 },
    ]);
    expect(requests[0]).toMatchObject({ kind: 'Fertilizer', noCharge: false });
    await expect(
      h.requestService.decide(
        requests[0].id,
        { decision: 'approve' },
        officer,
        NOW,
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('a beneficiary item the factory priced is charged like fertilizer', async () => {
    const h = scenario();
    h.prices.seed(price('Rice', '210.00'));
    h.batch({
      item: 'Rice',
      category: 'Beneficiary',
      qty: 500,
      expiry: '2027-06-30',
    });
    const { requests } = await logOrder(h, [{ item: 'Rice', quantityKg: 50 }]);
    expect(requests[0].noCharge).toBe(false);
    await deliverAll(h, requests[0].id, 50);
    expect(h.charges.rows).toEqual([
      expect.objectContaining({ ratePerKg: '210', totalCharge: '10500' }),
    ]);
    expect((await h.view.detail(requests[0].id)).noCharge).toBe(false);
  });

  it("another factory's price for the same name doesn't make it charged here", async () => {
    const h = scenario();
    h.prices.seed(price('Rice', '210.00', 2));
    h.batch({
      item: 'Rice',
      category: 'Beneficiary',
      qty: 500,
      expiry: '2027-06-30',
    });
    const { requests } = await logOrder(h, [{ item: 'Rice', quantityKg: 50 }]);
    await h.requestService.decide(
      requests[0].id,
      { decision: 'approve' },
      officer,
      NOW,
    );
    expect((await h.entity(requests[0].id)).ratePerKg).toBe('0.00');
  });
});

describe('3. delivering a "No charge" item', () => {
  it('records the delivery and stock as usual, but writes no charge: nothing is owed', async () => {
    const h = scenario();
    h.batch({
      item: 'Rice',
      category: 'Beneficiary',
      qty: 500,
      expiry: '2027-06-30',
    });
    const { requests } = await logOrder(h, [{ item: 'Rice', quantityKg: 50 }]);
    await deliverAll(h, requests[0].id, 50);
    const detail = await h.view.detail(requests[0].id);
    expect(detail).toMatchObject({
      status: 'Delivered',
      deliveredQtyKg: 50,
      noCharge: true,
    });
    expect(detail.payment).toMatchObject({ amountOwedRs: 0, outstandingRs: 0 });
    expect(h.charges.rows).toHaveLength(0);
    // the stock really went out
    expect((await h.position('Rice', at('2026-10-12'))).onHand).toBe(450);
  });

  it("the owner's notices say beneficiary item and No charge", async () => {
    const h = scenario();
    h.batch({
      item: 'Rice',
      category: 'Beneficiary',
      qty: 500,
      expiry: '2027-06-30',
    });
    const { requests } = await logOrder(h, [{ item: 'Rice', quantityKg: 50 }]);
    await deliverAll(h, requests[0].id, 50);
    // the delivered notice is due when the delivery was recorded
    await h.notificationService.sweep(at('2026-10-12'));
    const sent = (
      h.notifier.deliverToUser.mock.calls as [
        number,
        { title: string; body: string },
      ][]
    ).map((c) => c[1]);
    expect(sent.map((m) => m.title)).toEqual(
      expect.arrayContaining([
        'Beneficiary item approved: Rice',
        'Beneficiary item delivered: Rice',
      ]),
    );
    expect(sent.map((m) => m.title).join(' ')).not.toMatch(/Fertilizer/);
    expect(
      sent.find((m) => m.title.startsWith('Beneficiary item approved'))!.body,
    ).toMatch(/Payment: No charge\./);
    expect(
      sent.find((m) => m.title.startsWith('Beneficiary item delivered'))!.body,
    ).toMatch(/No charge\.$/);
  });

  it('fertilizer notices keep their wording', async () => {
    const h = scenario();
    h.batch({ qty: 500, expiry: '2027-06-30' });
    await h.ready(200);
    await h.notificationService.sweep(NOW);
    const approved = (
      h.notifier.deliverToUser.mock.calls as [
        number,
        { title: string; body: string },
      ][]
    ).find((c) => c[1].title === 'Fertilizer approved: Urea Fertilizer');
    expect(approved?.[0]).toBe(501);
    expect(approved?.[1].body).toContain('Payment: Deduct from tea payment.');
  });
});

describe('4. the portal views carry the kind', () => {
  it('the queue shows each request with its kind and whether it is charged', async () => {
    const h = scenario();
    await logOrder(h, [
      { item: 'Urea Fertilizer', quantityKg: 100 },
      { item: 'Rice', quantityKg: 20 },
    ]);
    const list = await h.view.list(1, NOW);
    expect(list.map((r) => [r.item, r.kind, r.noCharge])).toEqual(
      expect.arrayContaining([
        ['Urea Fertilizer', 'Fertilizer', false],
        ['Rice', 'Beneficiary', true],
      ]),
    );
  });
});
