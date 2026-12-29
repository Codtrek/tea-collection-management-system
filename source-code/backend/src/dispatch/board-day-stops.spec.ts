import type { AgentLocationPingEntity } from './agent-location-ping.entity';
import type { EstateEntity } from '../estates/estate.entity';
import type { FertilizerDeliveryEntity } from '../fertilizer/fertilizer-delivery.entity';
import type { FertilizerRequestEntity } from '../fertilizer/fertilizer-request.entity';
import { buildHarness, minutesAfter, NOW, TODAY } from './testing/harness';

/**
 * The board's stops, progress and positions for the selected date (Dispatch-Map addendum):
 * stops are that date's tea pickups + fertilizer deliveries on the routes each agent runs
 * (covers included); a fertilizer-only visit counts; a position is only ever a fix recorded on
 * that date.
 */
function scenario() {
  const h = buildHarness();
  h.permanent(1, 1);
  h.permanent(2, 2);
  h.estates.seed(
    {
      id: 101,
      name: 'Ambewela',
      routeId: 1,
      lat: '6.90',
      lng: '80.79',
    } as unknown as EstateEntity,
    {
      id: 102,
      name: 'Bogawantalawa',
      routeId: 1,
      lat: '6.95',
      lng: '80.70',
    } as unknown as EstateEntity,
  );
  return h;
}

const delivery = (o: Partial<FertilizerDeliveryEntity>) =>
  ({
    requestId: 7,
    estateId: 102,
    routeId: 1,
    scheduledDate: TODAY,
    outcome: null,
    recordedAt: null,
    cancelledAt: null,
    deliveredQtyKg: null,
    handoverQtyKg: null,
    ...o,
  }) as unknown as FertilizerDeliveryEntity;

describe('dispatch board: the date’s stops', () => {
  it('a fertilizer-only visit is a stop and counts toward progress', async () => {
    const h = scenario();
    h.fertRequests.seed({
      id: 7,
      item: 'Urea',
      quantityKg: '50',
    } as unknown as FertilizerRequestEntity);
    h.fertDeliveries.seed(delivery({}));
    h.record({ routeId: 1, agentId: 1, kg: 80, status: 'collected' });

    const board = await h.dispatch.board(1, NOW);
    const route = board.routes.find((r) => r.routeId === 1)!;
    expect(
      route.stops.map((s) => [s.name, s.status, s.fertilizer.length]),
    ).toEqual(expect.arrayContaining([['Bogawantalawa', 'pending', 1]]));
    expect(board.agents.find((a) => a.agentId === 1)).toMatchObject({
      stopsDone: 1,
      stopsTotal: 2,
    });
    expect(route.stops.find((s) => s.name === 'Bogawantalawa')).toMatchObject({
      lat: 6.95,
      lng: 80.7,
      next: true,
      fertilizer: [{ item: 'Urea', qtyKg: 50, outcome: null }],
    });
  });

  it('a cancelled delivery and another day’s records are not stops', async () => {
    const h = scenario();
    h.fertRequests.seed({
      id: 7,
      item: 'Urea',
      quantityKg: '50',
    } as unknown as FertilizerRequestEntity);
    h.fertDeliveries.seed(delivery({ cancelledAt: NOW }));
    h.record({ routeId: 1, kg: 80, status: 'approved', date: '2026-10-08' });
    const board = await h.dispatch.board(1, NOW);
    expect(board.routes.find((r) => r.routeId === 1)!.stops).toEqual([]);
    expect(board.agents.find((a) => a.agentId === 1)).toMatchObject({
      stopsDone: 0,
      stopsTotal: 0,
    });
  });

  it('a covering agent’s progress includes the covered route', async () => {
    const h = scenario();
    h.cover(1, 2, 'ACTIVE');
    h.record({ routeId: 1, kg: 60, status: 'approved' });
    h.record({ routeId: 2, kg: 90, status: 'collected' });
    const board = await h.dispatch.board(1, NOW);
    expect(board.agents.find((a) => a.agentId === 2)).toMatchObject({
      stopsDone: 1,
      stopsTotal: 2,
    });
  });
});

describe('dispatch board: positions are only from the selected date', () => {
  const ping = (agentId: number, at: Date) =>
    ({
      agentId,
      recordedAt: at,
      receivedAt: at,
      lat: '6.93',
      lng: '80.75',
      accuracyM: '18',
      source: 'ping',
    }) as unknown as AgentLocationPingEntity;

  it('a fix from yesterday gives no position today ("No location today")', async () => {
    const h = scenario();
    h.pings.seed(ping(1, minutesAfter(NOW, -24 * 60)));
    const a = (await h.dispatch.board(1, NOW)).agents.find(
      (x) => x.agentId === 1,
    )!;
    expect(a).toMatchObject({
      position: null,
      freshness: 'none',
      lastSeen: null,
    });
  });

  it('today’s latest fix is used, with its accuracy', async () => {
    const h = scenario();
    h.pings.seed(
      ping(1, minutesAfter(NOW, -40)),
      ping(1, minutesAfter(NOW, -3)),
    );
    const a = (await h.dispatch.board(1, NOW)).agents.find(
      (x) => x.agentId === 1,
    )!;
    expect(a).toMatchObject({
      position: { lat: 6.93, lng: 80.75, accuracyM: 18 },
      freshness: 'fresh',
      ageMin: 3,
    });
  });

  it('looking at a past date shows that date’s last fix, not a later one', async () => {
    const h = scenario();
    const yesterdayEvening = minutesAfter(NOW, -14 * 60);
    h.pings.seed(ping(1, yesterdayEvening), ping(1, minutesAfter(NOW, -5)));
    const a = (await h.dispatch.board(1, NOW, '2026-10-08')).agents.find(
      (x) => x.agentId === 1,
    )!;
    expect(a.lastSeen).toBe(yesterdayEvening.toISOString());
  });
});

describe('dispatch board: where the map centres when it has nothing to show', () => {
  it('the factory location from Factory Setup wins', async () => {
    const h = scenario();
    h.settings.factoryLocation.mockResolvedValue({
      lat: 6.97,
      lng: 80.78,
    });
    expect((await h.dispatch.board(1, NOW)).mapCentre).toEqual({
      lat: 6.97,
      lng: 80.78,
      source: 'factory',
    });
  });

  it('without it, the middle of the active estates; with neither, null', async () => {
    const h = scenario();
    for (const e of h.estates.rows)
      (e as unknown as { status: string }).status = 'active';
    expect((await h.dispatch.board(1, NOW)).mapCentre).toEqual({
      lat: 6.925,
      lng: 80.745,
      source: 'estates',
    });
    h.estates.rows.length = 0;
    expect((await h.dispatch.board(1, NOW)).mapCentre).toBeNull();
  });
});
