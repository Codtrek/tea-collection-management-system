import { NotFoundException } from '@nestjs/common';
import { daysFromToday } from '../testing/test-dates';
import type { AppRole } from '../auth/role-map';
import { formatBatchId } from './fertilizer-map';
import {
  buildFertilizerHarness,
  NOW,
  officer,
} from './testing/fertilizer-harness';

/**
 * Multi-factory separation, F5: stock, batches, movements and the request flow belong to one
 * factory. Another factory's batch or request answers 404 (the same as a missing one) and
 * nothing is written; a request is covered only from its own factory's stock.
 */
const asActor = (factoryId: number) => ({
  name: officer.name,
  role: officer.role as AppRole,
  factoryId,
});
const one = asActor(1);
const two = { ...officer, factoryId: 2 };

/** A batch of factory 2, next to the harness's factory-1 world. */
function otherFactoryBatch(h: ReturnType<typeof buildFertilizerHarness>) {
  const b = h.batch({ qty: 400, expiry: '2027-06-01', lot: 'B-LOT' });
  b.factoryId = 2;
  return b;
}

describe('Fertilizer — factory separation (F5)', () => {
  it('lists, alerts and positions show only the caller’s factory’s stock', async () => {
    const h = buildFertilizerHarness();
    h.batch({ qty: 100, expiry: '2027-01-01' });
    otherFactoryBatch(h);
    const batches = await h.stock.listBatches(1);
    expect(batches).toHaveLength(1);
    expect(batches[0].quantityKg).toBe(100);
    const [position] = await h.stock.listPositions(1, NOW);
    expect(position.onHand).toBe(100);
    expect(await h.stock.listPositions(2, NOW)).toEqual([
      expect.objectContaining({ onHand: 400 }),
    ]);
  });

  it('another factory’s batch is 404 for reading, writing off and stock movements; nothing changes', async () => {
    const h = buildFertilizerHarness();
    const b = otherFactoryBatch(h);
    const id = formatBatchId(b.id);
    const missing = 'FB-9999';
    const msg = (e: unknown) => (e as Error).message;

    const read = await h.stock.getBatch(id, 1).catch((e: unknown) => e);
    const none = await h.stock.getBatch(missing, 1).catch((e: unknown) => e);
    expect(read).toBeInstanceOf(NotFoundException);
    expect(msg(read)).toBe(msg(none).replace(missing, id));

    await expect(
      h.stock.writeOffBatch(id, { reason: 'damaged', quantityKg: 10 }, one),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      h.stock.recordMovement(
        {
          type: 'Incoming',
          batchId: id,
          quantityKg: 10,
          date: '2026-10-09',
          unitCost: 80,
        },
        one,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      h.stock.recordMovement(
        {
          type: 'Outgoing',
          batchId: id,
          quantityKg: 10,
          date: '2026-10-09',
          destination: 'Somewhere',
        },
        one,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(b.quantityKg).toBe('400');
    expect(h.movements.rows).toHaveLength(0);
    expect(h.audit.write).not.toHaveBeenCalled();
  });

  it('a new batch belongs to the caller’s factory', async () => {
    const h = buildFertilizerHarness();
    await h.stock.recordMovement(
      {
        type: 'Incoming',
        item: 'Urea Fertilizer',
        expiryDate: '2027-03-01',
        quantityKg: 50,
        date: '2026-10-09',
        unitCost: 80,
      },
      asActor(2),
    );
    expect(h.batches.rows.map((r) => r.factoryId)).toEqual([2]);
    expect(await h.stock.listBatches(1)).toEqual([]);
  });

  it('ad-hoc stock can’t be billed to an estate that doesn’t supply the factory', async () => {
    const h = buildFertilizerHarness();
    const b = h.batch({ qty: 100, expiry: daysFromToday(365) });
    h.memberships.rows.find((m) => m.estateId === 2)!.factoryId = 2;
    await expect(
      h.stock.recordMovement(
        {
          type: 'Outgoing',
          batchId: formatBatchId(b.id),
          quantityKg: 10,
          date: '2026-10-09',
          destination: 'Hilltop Estate',
          estateId: 'EST-0002',
          ratePerKg: 90,
        },
        one,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(b.quantityKg).toBe('100');
    expect(h.charges.rows).toHaveLength(0);
  });

  it('a request is covered only from its own factory’s stock', async () => {
    const h = buildFertilizerHarness();
    otherFactoryBatch(h); // 400 kg, but at factory 2
    const id = await h.request(100);
    await expect(
      h.requestService.decide(id, { decision: 'approve' }, officer, NOW),
    ).rejects.toThrow(/Only 0 kg of Urea Fertilizer is available/);
    expect(h.allocations.rows).toHaveLength(0);
  });

  it('a request can’t be logged for an estate that doesn’t supply the caller’s factory', async () => {
    const h = buildFertilizerHarness();
    await expect(
      h.requestService.createRequests(
        {
          estateId: 1,
          items: [{ item: 'Urea Fertilizer', quantityKg: 10 }],
          paymentMethod: 'deduct',
        },
        'web',
        two,
        NOW,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(h.requests.rows).toHaveLength(0);
  });

  it('another factory’s request is 404 at every step, and nothing changes', async () => {
    const h = buildFertilizerHarness();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const fresh = await h.request(50);
    const ready = await h.ready(60);
    const before = JSON.stringify(h.requests.rows);
    const events = h.events.rows.length;

    const steps: Promise<unknown>[] = [
      h.requestService.decide(fresh, { decision: 'approve' }, two, NOW),
      h.requestService.decide(
        fresh,
        { decision: 'reject', reason: 'no' },
        two,
        NOW,
      ),
      h.requestService.cancel(fresh, 'no', two, NOW),
      h.delivery.markReady(fresh, two, NOW),
      h.delivery.moveToLive(ready, two, NOW),
      h.delivery.changeDate(ready, '2026-10-12', 'moved', two, NOW),
      h.delivery.handover(ready, 60, two, NOW),
      h.delivery.checkIn(ready, 60, two, NOW),
      h.delivery.retry(ready, undefined, two, NOW),
      h.delivery.releaseShortfall(ready, 'gone', two, NOW),
    ];
    for (const step of steps) {
      await expect(step).rejects.toBeInstanceOf(NotFoundException);
    }
    expect(JSON.stringify(h.requests.rows)).toBe(before);
    expect(h.events.rows).toHaveLength(events);
    expect((await h.view.list(2, NOW)).map((r) => r.id)).toEqual([]);
    expect((await h.view.list(1, NOW)).map((r) => r.id).sort()).toEqual(
      [fresh, ready].sort(),
    );
  });
});

describe('Fertilizer — each factory its own item prices (F8a)', () => {
  it('an item priced only at another factory is refused with the price message; nothing is allocated', async () => {
    const h = buildFertilizerHarness();
    h.batch({ qty: 500, expiry: '2027-01-01' });
    const id = await h.request(50);
    // the only Urea price belongs to factory 2: factory 1 never uses it
    for (const p of h.prices.rows) p.factoryId = 2;
    const before = JSON.stringify(h.requests.rows);
    await expect(
      h.requestService.decide(id, { decision: 'approve' }, officer, NOW),
    ).rejects.toThrow(/No price is set for Urea Fertilizer/);
    expect(h.allocations.rows).toHaveLength(0);
    expect(JSON.stringify(h.requests.rows)).toBe(before);
  });
});
