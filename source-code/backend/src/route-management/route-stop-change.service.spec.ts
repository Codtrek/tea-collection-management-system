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

  it('every estate a save moves gets the same reason on its own audit entry', async () => {
    const h = setup();
    const reason = 'Re-zoned; the bridge on the old road is closed';
    await h.stops.setStops(
      manager,
      1,
      { estateIds: [11, 12, 13, 21, 22], confirmMoves: true, reason },
      NOW,
    );
    const moves = h.audit.record.mock.calls
      .map(
        ([, entry]) =>
          entry as { action: string; record: string; reason?: string },
      )
      .filter((e) => e.action === 'Moved estate to another route');
    expect(moves.map((e) => [e.record, e.reason])).toEqual([
      ['EST-0021 Estate 21', reason],
      ['EST-0022 Estate 22', reason],
    ]);
  });

  it('a move is one transaction: if any write fails, the estate, its link and its records stay as they were', async () => {
    const h = setup();
    h.tx.rollbackOnThrow = true;
    const rec = h.record({
      routeId: 2,
      estateId: 21,
      kg: 0,
      date: '2026-10-12',
      status: 'approved',
    });
    // the record is written last: by then the estate and its link are already on route 1
    jest
      .spyOn(h.records, 'save')
      .mockRejectedValueOnce(new Error('connection lost'));

    await expect(
      h.stops.setStops(
        manager,
        1,
        { estateIds: [11, 21, 12, 13], confirmMoves: true, reason: 'Closer' },
        NOW,
      ),
    ).rejects.toThrow('connection lost');

    expect(h.estates.rows.find((e) => e.id === 21)).toMatchObject({
      routeId: 2,
      routeName: 'Route 2',
      routeStopOrder: 1,
    });
    expect(h.order(1)).toEqual([11, 12, 13]);
    expect(h.order(2)).toEqual([21, 22]);
    expect(h.links.rows.find((l) => l.estateId === 21)?.routeId).toBe(2);
    expect(h.records.rows.find((r) => r.id === rec.id)?.routeId).toBe(2);
    expect(h.audit.record).not.toHaveBeenCalled();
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

  describe("move preview (the editor's confirmation)", () => {
    /** Estate 21 (route 2) with collections and fertilizer in every state that matters. */
    function seeded() {
      const h = setup();
      const rec = (
        status: 'approved' | 'submitted' | 'agent_assigned' | 'collected',
        date: string,
      ) => h.record({ routeId: 2, kg: 0, status, date, estateId: 21 });
      rec('approved', TODAY); // moves
      rec('submitted', '2026-10-14'); // moves
      rec('agent_assigned', '2026-10-08'); // before the move: stays
      rec('collected', '2026-10-02'); // done: stays
      h.record({ routeId: 2, kg: 0, status: 'approved', estateId: 22 }); // another estate
      const ready = h.fertilizer(21, 2, 'Ready for dispatch'); // moves
      h.fertilizer(21, 2, 'Requested'); // moves
      const delivered = h.fertilizer(21, 2, 'Delivered'); // stays
      h.delivery(ready.id, 21, 2, '2026-10-12'); // moves (to route 1's next day)
      h.delivery(delivered.id, 21, 2, '2026-10-05', {
        outcome: 'delivered',
      } as never); // stays
      h.delivery(ready.id, 21, 2, '2026-10-06', {
        cancelledAt: NOW,
      }); // stays
      h.pattern(1, [2]); // route 1 runs on Tuesdays only
      return h;
    }

    const snapshot = (h: ReturnType<typeof setup>) =>
      JSON.stringify([
        h.estates.rows,
        h.records.rows,
        h.fertRequests.rows,
        h.fertDeliveries.rows,
        h.links.rows,
        h.pending.rows,
      ]);

    it('lists exactly what the real move then changes', async () => {
      const h = seeded();
      const preview = await h.stops.previewMoves(manager, 1, [21], NOW);
      expect(preview.effectiveDate).toBe(TODAY);
      // Friday 2026-10-09; route 1 runs on Tuesdays
      expect(preview.ownerNextCollectionDay).toBe('2026-10-13');
      expect(preview.estates).toHaveLength(1);
      const p = preview.estates[0];
      expect(p).toMatchObject({
        estateId: 21,
        estateNo: 'EST-0021',
        fromRoute: { id: 2, name: 'Route 2' },
        blocked: null,
      });

      const routeOf = <T extends { routeId: number | null }>(rows: T[]) =>
        new Map(rows.map((r) => [r, r.routeId]));
      const recBefore = routeOf(h.records.rows);
      const reqBefore = routeOf(h.fertRequests.rows);
      const delBefore = new Map(
        h.fertDeliveries.rows.map((d) => [d, d.routeId]),
      );

      await h.stops.setStops(
        manager,
        1,
        { estateIds: [11, 12, 13, 21], confirmMoves: true, reason: 'Re-zoned' },
        NOW,
      );

      const changed = <T extends { routeId: number | null }>(
        before: Map<T, number | null>,
      ) => [...before].filter(([r, was]) => r.routeId !== was).map(([r]) => r);
      expect(p.records.map((r) => r.recordId).sort()).toEqual(
        changed(recBefore)
          .map((r) => r.id)
          .sort(),
      );
      expect(p.records).toHaveLength(2);
      expect(p.fertilizerRequests).toHaveLength(2);
      expect(p.fertilizerRequests.map((q) => q.requestId).sort()).toEqual(
        changed(reqBefore)
          .map((q) => `#${q.id}`)
          .sort(),
      );
      const moved = changed(delBefore);
      expect(p.deliveries.map((d) => d.deliveryId).sort()).toEqual(
        moved.map((d) => d.id).sort(),
      );
      expect(p.deliveries).toEqual([
        expect.objectContaining({
          scheduledDate: '2026-10-12',
          newDate: '2026-10-13',
        }),
      ]);
      expect(moved.map((d) => d.scheduledDate)).toEqual(['2026-10-13']);
    });

    it('writes nothing and records no audit entry', async () => {
      const h = seeded();
      const before = snapshot(h);
      await h.stops.previewMoves(manager, 1, [21, 11, 22], NOW);
      expect(snapshot(h)).toBe(before);
      expect(h.audit.record).not.toHaveBeenCalled();
    });

    it('lists only estates that are on another route', async () => {
      const h = seeded();
      h.estate(15, null, null);
      const preview = await h.stops.previewMoves(manager, 1, [11, 15, 22], NOW);
      expect(preview.estates.map((e) => e.estateId)).toEqual([22]);
    });

    it('shows the same refusal the move gives while fertilizer is with an agent', async () => {
      const h = setup();
      h.fertilizer(21, 2, 'Picked up');
      const preview = await h.stops.previewMoves(manager, 1, [21], NOW);
      const refusal = await h.stops
        .setStops(
          manager,
          1,
          { estateIds: [11, 12, 13, 21], confirmMoves: true, reason: 'x' },
          NOW,
        )
        .catch((e: Error) => e.message);
      expect(preview.estates[0].blocked).toBe(refusal);
      expect(refusal).toBe(
        'Estate 21 has fertilizer with an agent (Picked up). Move it after that delivery.',
      );
    });

    it('moves from tomorrow once either route has started collecting', async () => {
      const h = setup();
      h.record({ routeId: 2, agentId: 2, kg: 25 }); // route 2 has started
      const preview = await h.stops.previewMoves(manager, 1, [21], NOW);
      expect(preview.effectiveDate).toBe(TOMORROW);
      expect(preview.ownerNextCollectionDay).toBe(TOMORROW);
    });

    it("never reads another factory's route or estates", async () => {
      const h = setup();
      await expect(h.stops.previewMoves(manager, 9, [11], NOW)).rejects.toThrow(
        new NotFoundException('No route 9.'),
      );
      h.estate(90, 9, 1, { link: null });
      await expect(h.stops.previewMoves(manager, 1, [90], NOW)).rejects.toThrow(
        "EST-0090 is not one of your factory's suppliers.",
      );
      await expect(
        h.stops.previewMoves(manager, 1, [999], NOW),
      ).rejects.toThrow(new NotFoundException('No estate EST-0999.'));
    });
  });
});

describe('scheduled stop changes per factory (F3)', () => {
  const due = (changeGroup: string, factoryId: number) =>
    ({
      changeGroup,
      factoryId,
      routeId: factoryId,
      estateIds: [],
      status: 'pending',
      effectiveDate: TODAY,
    }) as never;

  it("a routes request applies only its own factory's due changes", async () => {
    const h = setup();
    h.pending.seed(due('g-b', 2));
    const apply = jest
      .spyOn(
        h.stops as unknown as { applyGroup: () => Promise<number> },
        'applyGroup',
      )
      .mockResolvedValue(1);
    expect(await h.stops.applyDue(NEXT_DAY, 1)).toBe(0);
    expect(apply).not.toHaveBeenCalled();
  });

  it('the minute job applies every factory, and one failing change does not stop the others', async () => {
    const h = setup();
    h.pending.seed(due('g-a', 1), due('g-b', 2));
    jest
      .spyOn(
        h.stops as unknown as { applyGroup: () => Promise<number> },
        'applyGroup',
      )
      .mockRejectedValueOnce(new Error('deadlock'))
      .mockResolvedValueOnce(1);
    expect(await h.stops.applyDue(NEXT_DAY)).toBe(1);
  });
});
