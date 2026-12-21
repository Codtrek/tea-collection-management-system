import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { NOW, TODAY } from '../dispatch/testing/harness';
import { buildRoutesHarness, manager } from './testing/routes-harness';

const TOMORROW = '2026-10-10';
const NEXT_DAY = new Date('2026-10-10T04:00:00.000Z');

function setup() {
  const h = buildRoutesHarness();
  h.onRoute(1, [11, 12, 13]);
  h.onRoute(2, [21, 22]);
  return h;
}

describe('RouteStopChangeService (Routes-Addendum §4)', () => {
  it('reorders a route and renumbers it 1..n', async () => {
    const h = setup();
    const res = await h.stops.setStops(
      manager,
      1,
      { estateIds: [13, 11, 12] },
      NOW,
    );
    expect(res).toMatchObject({
      applied: true,
      reordered: true,
      effectiveDate: TODAY,
    });
    expect(h.order(1)).toEqual([13, 11, 12]);
    expect(
      h.estates.rows
        .filter((e) => e.routeId === 1)
        .map((e) => e.routeStopOrder)
        .sort(),
    ).toEqual([1, 2, 3]);
    expect(h.audit.record).toHaveBeenCalledWith(
      manager,
      expect.objectContaining({
        action: 'Changed route stops',
        module: 'Routes',
        recordHref: '/routes/1',
        before: { stops: ['Estate 11', 'Estate 12', 'Estate 13'] },
        after: { stops: ['Estate 13', 'Estate 11', 'Estate 12'] },
      }),
    );
  });

  it('an estate on another route: asks first, then needs a reason', async () => {
    const h = setup();
    const ask = h.stops.setStops(
      manager,
      1,
      { estateIds: [11, 12, 13, 21] },
      NOW,
    );
    await expect(ask).rejects.toBeInstanceOf(ConflictException);
    await ask.catch((e: ConflictException) =>
      expect(e.getResponse()).toEqual({
        code: 'ESTATE_ON_OTHER_ROUTE',
        message: 'Currently on Route 2. Move it here?',
        estates: [
          { estateId: 21, name: 'Estate 21', routeId: 2, routeName: 'Route 2' },
        ],
      }),
    );
    await expect(
      h.stops.setStops(
        manager,
        1,
        { estateIds: [11, 12, 13, 21], confirmMoves: true },
        NOW,
      ),
    ).rejects.toThrow(
      new BadRequestException(
        'Give a reason for moving an estate to another route.',
      ),
    );
    expect(h.order(2)).toEqual([21, 22]);
  });

  it('a move: the estate is on exactly one route, the old route closes up, and its link follows', async () => {
    const h = setup();
    const res = await h.stops.setStops(
      manager,
      1,
      {
        estateIds: [11, 21, 12, 13],
        confirmMoves: true,
        reason: 'Closer to route 1',
      },
      NOW,
    );
    expect(res.moved).toEqual([
      {
        estateId: 21,
        name: 'Estate 21',
        fromRouteId: 2,
        fromRouteName: 'Route 2',
      },
    ]);
    expect(h.order(1)).toEqual([11, 21, 12, 13]);
    expect(h.order(2)).toEqual([22]);
    expect(h.estates.rows.find((e) => e.id === 22)?.routeStopOrder).toBe(1);
    const moved = h.estates.rows.find((e) => e.id === 21)!;
    expect(moved).toMatchObject({
      routeId: 1,
      routeName: 'Route 1',
      routeStopOrder: 2,
    });
    expect(h.links.rows.find((l) => l.estateId === 21)?.routeId).toBe(1);
    expect(h.audit.record).toHaveBeenCalledWith(
      manager,
      expect.objectContaining({
        action: 'Moved estate to another route',
        record: 'EST-0021 Estate 21',
        details: 'Route 2 → Route 1',
        reason: 'Closer to route 1',
      }),
    );
  });

  it('a move takes uncollected collections and undelivered fertilizer along; finished history stays', async () => {
    const h = setup();
    const waiting = h.record({
      routeId: 2,
      kg: 0,
      status: 'approved',
      date: TODAY,
    });
    waiting.estateId = 21;
    const done = h.record({
      routeId: 2,
      kg: 30,
      status: 'collected',
      date: '2026-10-01',
    });
    done.estateId = 21;
    const open = h.fertilizer(21, 2, 'Ready for dispatch');
    const delivery = h.delivery(open.id, 21, 2, '2026-10-12');
    const closed = h.fertilizer(21, 2, 'Delivered');
    h.pattern(1, [2]); // route 1 runs on Tuesdays only

    await h.stops.setStops(
      manager,
      1,
      { estateIds: [11, 12, 13, 21], confirmMoves: true, reason: 'Re-zoned' },
      NOW,
    );

    expect(waiting).toMatchObject({ routeId: 1, routeName: 'Route 1' });
    expect(done).toMatchObject({ routeId: 2, routeName: 'Route 2' });
    expect(open.routeId).toBe(1);
    expect(closed.routeId).toBe(2);
    // 2026-10-12 is a Monday; route 1's next day is Tuesday the 13th
    expect(delivery).toMatchObject({ routeId: 1, scheduledDate: '2026-10-13' });
  });

  it('refuses a move while fertilizer for the estate is with an agent', async () => {
    const h = setup();
    h.fertilizer(21, 2, 'Out for delivery');
    await expect(
      h.stops.setStops(
        manager,
        1,
        { estateIds: [11, 12, 13, 21], confirmMoves: true, reason: 'x' },
        NOW,
      ),
    ).rejects.toThrow(
      'Estate 21 has fertilizer with an agent (Out for delivery). Move it after that delivery.',
    );
    expect(h.order(2)).toEqual([21, 22]);
  });

  it('a supplier is never just taken off a route; an unlinked estate can be', async () => {
    const h = setup();
    await expect(
      h.stops.setStops(manager, 1, { estateIds: [11, 12] }, NOW),
    ).rejects.toThrow(
      new BadRequestException(
        'Estate 13 is a supplier of this factory, so it stays on a route. Move it to another route instead.',
      ),
    );
    h.estate(14, 1, 4, { link: null });
    await h.stops.setStops(manager, 1, { estateIds: [11, 12, 13] }, NOW);
    expect(h.estates.rows.find((e) => e.id === 14)).toMatchObject({
      routeId: null,
      routeStopOrder: null,
    });
  });

  it('adds an approved supplier that has no route', async () => {
    const h = setup();
    h.estate(15, null, null);
    const res = await h.stops.setStops(
      manager,
      1,
      { estateIds: [15, 11, 12, 13] },
      NOW,
    );
    expect(res.added).toBe(1);
    expect(h.order(1)).toEqual([15, 11, 12, 13]);
  });

  it("can't touch another factory's route or estates", async () => {
    const h = setup();
    await expect(
      h.stops.setStops(manager, 9, { estateIds: [] }, NOW),
    ).rejects.toThrow(new NotFoundException('No route 9.'));
    h.estate(90, 9, 1, { link: null });
    await expect(
      h.stops.setStops(manager, 1, { estateIds: [11, 12, 13, 90] }, NOW),
    ).rejects.toThrow("EST-0090 is not one of your factory's suppliers.");
    h.estate(91, null, null, { link: 'pending' });
    await expect(
      h.stops.setStops(manager, 1, { estateIds: [11, 12, 13, 91] }, NOW),
    ).rejects.toThrow("EST-0091 is not one of your factory's suppliers.");
  });

  describe('when collecting has started today', () => {
    it('stores the change for tomorrow and applies it then; today is untouched', async () => {
      const h = setup();
      h.record({ routeId: 2, agentId: 2, kg: 25 }); // route 2 has started
      const res = await h.stops.setStops(
        manager,
        1,
        { estateIds: [11, 12, 13, 21], confirmMoves: true, reason: 'Re-zoned' },
        NOW,
      );
      expect(res).toMatchObject({ applied: false, effectiveDate: TOMORROW });
      expect(h.order(2)).toEqual([21, 22]);
      expect(
        h.pending.rows.map((p) => [p.routeId, p.estateIds, p.status]),
      ).toEqual([
        [1, [11, 12, 13, 21], 'pending'],
        [2, [22], 'pending'],
      ]);
      expect(await h.stops.pendingFor(manager, 1)).toMatchObject({
        effectiveDate: TOMORROW,
        otherRouteIds: [2],
        createdBy: 'R. Silva',
      });
      // another edit on either route waits for this one
      await expect(
        h.stops.setStops(manager, 2, { estateIds: [22, 21] }, NOW),
      ).rejects.toThrow(
        `A change to Route 2 is already scheduled for ${TOMORROW}. Cancel it first.`,
      );

      expect(await h.stops.applyDue(NOW)).toBe(0);
      expect(await h.stops.applyDue(NEXT_DAY)).toBe(1);
      expect(h.order(1)).toEqual([11, 12, 13, 21]);
      expect(h.order(2)).toEqual([22]);
      expect(h.pending.rows.every((p) => p.status === 'applied')).toBe(true);
    });

    it('is cancelled, with the reason, if an estate it moves has moved elsewhere meanwhile', async () => {
      const h = setup();
      h.record({ routeId: 1, agentId: 1, kg: 25 });
      await h.stops.setStops(
        manager,
        1,
        { estateIds: [11, 12, 13, 21], confirmMoves: true, reason: 'x' },
        NOW,
      );
      const e21 = h.estates.rows.find((e) => e.id === 21)!;
      e21.routeId = 3;
      e21.routeName = 'Route 3';
      await h.stops.applyDue(NEXT_DAY);
      expect(h.pending.rows.map((p) => p.status)).toEqual([
        'cancelled',
        'cancelled',
      ]);
      expect(h.pending.rows[0].cancelNote).toBe(
        'Estate 21 moved to Route 3 after the change was made.',
      );
      expect(h.order(1)).toEqual([11, 12, 13]);
    });

    it('can be cancelled by the user', async () => {
      const h = setup();
      h.record({ routeId: 1, agentId: 1, kg: 25 });
      await h.stops.setStops(manager, 1, { estateIds: [13, 12, 11] }, NOW);
      await h.stops.cancelPending(manager, 1, NOW);
      expect(h.pending.rows[0]).toMatchObject({
        status: 'cancelled',
        cancelNote: 'Cancelled by R. Silva',
      });
      expect(await h.stops.pendingFor(manager, 1)).toBeNull();
      await h.stops.applyDue(NEXT_DAY);
      expect(h.order(1)).toEqual([11, 12, 13]);
    });
  });
});
