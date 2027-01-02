import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  buildHarness,
  minutesAfter,
  NOW,
  officer,
  TODAY,
} from './testing/harness';

/**
 * Pins what Dispatch does TODAY, before route assignment moves into a shared service
 * (Routes-Addendum). Exact rows written, notifications, audit entries, error texts and the
 * shapes the agent API returns. The refactor that follows must pass this file unchanged; an
 * intended behaviour change edits only the test it changes, in its own commit.
 *
 * Agents 1–5: R. Senanayake, W. Gunaratne, K. Weerasinghe, N. Perera, D. Silva.
 * Routes 1–4 run every day; agents 1–4 own them; agent 5 runs no route.
 */
const YESTERDAY = '2026-10-08';

function scenario() {
  const h = buildHarness();
  const perms = [1, 2, 3, 4].map((r) => h.permanent(r, r));
  return { h, perms };
}

/** Every field a new assignment row carries, so an added or changed field fails the pin. */
const ROW_FIELDS = [
  'routeId',
  'factoryId',
  'agentId',
  'type',
  'status',
  'validFrom',
  'validTo',
  'createdBy',
  'acceptedAt',
  'respondedAt',
  'expiresAt',
  'reason',
  'coversAssignmentId',
  'stopScope',
] as const;

function pick(row: object): Record<string, unknown> {
  const r = row as Record<string, unknown>;
  return Object.fromEntries(ROW_FIELDS.map((k) => [k, r[k]]));
}

const PUBLIC_ASSIGNMENT_KEYS = [
  'agentId',
  'expiresAt',
  'id',
  'routeId',
  'status',
  'type',
  'validFrom',
  'validTo',
];

describe('Dispatch pin: reassignment "today only"', () => {
  it('writes one ACTIVE one-day COVER over the owner, cancels a standing cover, notifies and audits', async () => {
    const { h, perms } = scenario();
    const standing = h.cover(1, 3, 'PENDING', { reason: 'Fever' });

    const result = await h.dispatch.reassign(
      1,
      { agentId: 5, scope: 'today' },
      officer,
      NOW,
    );

    const created = h.assignments.rows.find((a) => a.id === result.id)!;
    expect(pick(created)).toEqual({
      routeId: 1,
      factoryId: 1,
      agentId: 5,
      type: 'COVER',
      status: 'ACTIVE',
      validFrom: TODAY,
      validTo: TODAY,
      createdBy: 'S. Fernando',
      acceptedAt: NOW,
      respondedAt: NOW,
      expiresAt: null,
      reason: 'Reassigned for today only',
      coversAssignmentId: perms[0].id,
      stopScope: null,
    });
    expect(standing).toMatchObject({
      status: 'CANCELLED',
      respondedAt: NOW,
      reason: 'Fever · Replaced by an officer reassignment',
    });
    // the owner's permanent row is untouched
    expect(perms[0]).toMatchObject({
      status: 'ACTIVE',
      validFrom: '2026-01-01',
      validTo: null,
      respondedAt: null,
    });
    expect(h.assignments.rows).toHaveLength(6);

    expect(h.notifier.notifyAgent.mock.calls).toEqual([
      [
        5,
        {
          type: 'route_reassigned',
          title: 'Route 1 is yours today',
          body: 'S. Fernando assigned you Route 1 for today.',
          referenceId: result.id,
          referenceType: 'route_assignments',
        },
      ],
    ]);
    expect(h.audit.record.mock.calls).toEqual([
      [
        officer,
        {
          action: 'Reassigned route (today only)',
          module: 'Dispatch',
          record: 'Route 1 → D. Silva',
        },
      ],
    ]);
    expect(result).toEqual({
      id: result.id,
      routeId: 1,
      agentId: 5,
      type: 'COVER',
      status: 'ACTIVE',
      validFrom: TODAY,
      validTo: TODAY,
      expiresAt: null,
    });
    expect(Object.keys(result).sort()).toEqual(PUBLIC_ASSIGNMENT_KEYS);
    expect(await h.resolver.getAgentForRoute(1, TODAY)).toMatchObject({
      agentId: 5,
      covering: true,
    });
    expect(await h.resolver.getAgentForRoute(1, '2026-10-10')).toMatchObject({
      agentId: 1,
      covering: false,
    });
  });

  it('on a route nobody owns, covers nothing', async () => {
    const h = buildHarness();
    const result = await h.dispatch.reassign(
      1,
      { agentId: 5, scope: 'today' },
      officer,
      NOW,
    );
    expect(
      h.assignments.rows.find((a) => a.id === result.id)?.coversAssignmentId,
    ).toBeNull();
  });
});

describe('Dispatch pin: reassignment "from now on"', () => {
  it('ends the old owner yesterday, cancels covers, opens a new PERMANENT, notifies both and audits', async () => {
    const { h, perms } = scenario();
    const standing = h.cover(1, 3, 'ACTIVE', { reason: null });

    const result = await h.dispatch.reassign(
      1,
      { agentId: 5, scope: 'permanent' },
      officer,
      NOW,
    );

    expect(perms[0]).toMatchObject({
      status: 'ACTIVE',
      validFrom: '2026-01-01',
      validTo: YESTERDAY,
      respondedAt: NOW,
    });
    expect(standing).toMatchObject({
      status: 'CANCELLED',
      respondedAt: NOW,
      reason: 'Route permanently reassigned',
    });
    const created = h.assignments.rows.find((a) => a.id === result.id)!;
    expect(pick(created)).toEqual({
      routeId: 1,
      factoryId: 1,
      agentId: 5,
      type: 'PERMANENT',
      status: 'ACTIVE',
      validFrom: TODAY,
      validTo: null,
      createdBy: 'S. Fernando',
      acceptedAt: NOW,
      respondedAt: NOW,
      expiresAt: null,
      reason: 'Permanent reassignment',
      coversAssignmentId: null,
      stopScope: null,
    });
    expect(h.assignments.rows).toHaveLength(6);

    expect(h.notifier.notifyAgent.mock.calls).toEqual([
      [
        5,
        {
          type: 'route_reassigned',
          title: 'You now own Route 1',
          body: 'S. Fernando assigned Route 1 to you from now on.',
          referenceId: result.id,
          referenceType: 'route_assignments',
        },
      ],
      [
        1,
        {
          type: 'route_reassigned',
          title: 'Route 1 reassigned',
          body: 'Route 1 is no longer yours — it now belongs to D. Silva.',
          referenceId: result.id,
          referenceType: 'route_assignments',
        },
      ],
    ]);
    expect(h.audit.record.mock.calls).toEqual([
      [
        officer,
        {
          action: 'Reassigned route (permanent)',
          module: 'Dispatch',
          record: 'Route 1 → D. Silva',
        },
      ],
    ]);
    expect(result).toEqual({
      id: result.id,
      routeId: 1,
      agentId: 5,
      type: 'PERMANENT',
      status: 'ACTIVE',
      validFrom: TODAY,
      validTo: null,
      expiresAt: null,
    });
  });

  it('cancels (rather than ends) an owner who only started today', async () => {
    const h = buildHarness();
    const started = h.permanent(1, 1, { validFrom: TODAY });
    await h.dispatch.reassign(
      1,
      { agentId: 5, scope: 'permanent' },
      officer,
      NOW,
    );
    expect(started).toMatchObject({
      status: 'CANCELLED',
      validTo: null,
      respondedAt: NOW,
    });
  });

  it('on a route nobody owns, notifies only the new owner', async () => {
    const h = buildHarness();
    await h.dispatch.reassign(
      1,
      { agentId: 5, scope: 'permanent' },
      officer,
      NOW,
    );
    expect(h.notifier.notifyAgent).toHaveBeenCalledTimes(1);
    expect(h.notifier.notifyAgent).toHaveBeenCalledWith(5, expect.anything());
  });
});

describe('Dispatch pin: cover request, accept, decline, expiry, return', () => {
  it('writes a PENDING one-day cover with a 15-minute expiry, notifies and audits', async () => {
    const { h, perms } = scenario();
    await h.dispatch.markAbsent(1, 'Fever', officer, NOW);
    h.notifier.notifyAgent.mockClear();
    h.audit.record.mockClear();

    const req = await h.dispatch.createCoverRequest(
      { routeId: 1, agentId: 5, reason: 'Fever' },
      officer,
      NOW,
    );

    const created = h.assignments.rows.find((a) => a.id === req.id)!;
    expect(pick(created)).toEqual({
      routeId: 1,
      factoryId: 1,
      agentId: 5,
      type: 'COVER',
      status: 'PENDING',
      validFrom: TODAY,
      validTo: TODAY,
      createdBy: 'S. Fernando',
      acceptedAt: null,
      respondedAt: null,
      expiresAt: minutesAfter(NOW, 15),
      reason: 'Fever',
      coversAssignmentId: perms[0].id,
      stopScope: null,
    });
    expect(h.notifier.notifyAgent.mock.calls).toEqual([
      [
        5,
        {
          type: 'cover_request',
          title: 'Cover request: Route 1',
          body: 'Route 1, 0 stops, no recent load history',
          referenceId: req.id,
          referenceType: 'route_assignments',
        },
      ],
    ]);
    expect(h.audit.record.mock.calls).toEqual([
      [
        officer,
        {
          action: 'Sent route cover request',
          module: 'Dispatch',
          record: 'Route 1 → D. Silva',
          details: 'Route 1, 0 stops, no recent load history',
        },
      ],
    ]);
    expect(req).toEqual({
      id: req.id,
      routeId: 1,
      agentId: 5,
      type: 'COVER',
      status: 'PENDING',
      validFrom: TODAY,
      validTo: TODAY,
      expiresAt: minutesAfter(NOW, 15).toISOString(),
    });

    // what the agent app lists
    const listed = await h.self.myCoverRequests(h.uid(5), NOW);
    expect(listed).toEqual([
      {
        id: req.id,
        routeId: 1,
        routeName: 'Route 1',
        type: 'COVER',
        status: 'PENDING',
        validFrom: TODAY,
        stops: 0,
        expectedKg: 0,
        summary: 'Route 1, 0 stops, no recent load history',
        expiresAt: minutesAfter(NOW, 15).toISOString(),
        requestedBy: 'S. Fernando',
      },
    ]);
  });

  it('accept makes it ACTIVE and the agent runs the route; audited as the agent', async () => {
    const { h } = scenario();
    await h.dispatch.markAbsent(1, undefined, officer, NOW);
    const req = await h.dispatch.createCoverRequest(
      { routeId: 1, agentId: 5 },
      officer,
      NOW,
    );
    h.audit.record.mockClear();
    const at = minutesAfter(NOW, 3);

    const res = await h.self.respondToCover(h.uid(5), req.id, 'accept', at);

    expect(h.assignments.rows.find((a) => a.id === req.id)).toMatchObject({
      status: 'ACTIVE',
      acceptedAt: at,
      respondedAt: at,
    });
    expect(res).toMatchObject({ id: req.id, status: 'ACTIVE' });
    expect(Object.keys(res).sort()).toEqual(PUBLIC_ASSIGNMENT_KEYS);
    expect(h.audit.record.mock.calls).toEqual([
      [
        { name: 'D. Silva', role: 'Officer', sub: h.uid(5) },
        {
          action: 'Accepted route cover',
          module: 'Dispatch',
          record: 'Route 1 ← D. Silva',
        },
      ],
    ]);
    expect(await h.resolver.getAgentForRoute(1, TODAY)).toMatchObject({
      agentId: 5,
      covering: true,
    });
  });

  it('decline makes it DECLINED; the owner still holds the route', async () => {
    const { h } = scenario();
    await h.dispatch.markAbsent(1, undefined, officer, NOW);
    const req = await h.dispatch.createCoverRequest(
      { routeId: 1, agentId: 5 },
      officer,
      NOW,
    );
    h.audit.record.mockClear();
    const at = minutesAfter(NOW, 2);

    await h.self.respondToCover(h.uid(5), req.id, 'decline', at);

    expect(h.assignments.rows.find((a) => a.id === req.id)).toMatchObject({
      status: 'DECLINED',
      acceptedAt: null,
      respondedAt: at,
    });
    expect(h.audit.record).toHaveBeenCalledTimes(1);
    expect(h.audit.record).toHaveBeenCalledWith(expect.anything(), {
      action: 'Declined route cover',
      module: 'Dispatch',
      record: 'Route 1 ← D. Silva',
    });
    expect((await h.resolver.getAgentForRoute(1, TODAY))?.agentId).toBe(1);
  });

  it('expires after the timeout: gone from the list, and accepting says so', async () => {
    const { h } = scenario();
    await h.dispatch.markAbsent(1, undefined, officer, NOW);
    const req = await h.dispatch.createCoverRequest(
      { routeId: 1, agentId: 5 },
      officer,
      NOW,
    );
    const late = minutesAfter(NOW, 16);
    expect(await h.self.myCoverRequests(h.uid(5), late)).toEqual([]);
    expect(h.assignments.rows.find((a) => a.id === req.id)?.status).toBe(
      'EXPIRED',
    );
    await expect(
      h.self.respondToCover(h.uid(5), req.id, 'accept', late),
    ).rejects.toThrow(new ConflictException('This cover request has expired.'));
  });

  it("the owner's return cancels the cover on his route and tells the cover agent", async () => {
    const { h } = scenario();
    await h.dispatch.markAbsent(1, undefined, officer, NOW);
    const req = await h.dispatch.createCoverRequest(
      { routeId: 1, agentId: 5, reason: 'Fever' },
      officer,
      NOW,
    );
    await h.self.respondToCover(
      h.uid(5),
      req.id,
      'accept',
      minutesAfter(NOW, 3),
    );
    h.notifier.notifyAgent.mockClear();
    const back = minutesAfter(NOW, 120);

    await h.dispatch.markAvailable(1, officer, back);

    expect(h.assignments.rows.find((a) => a.id === req.id)).toMatchObject({
      status: 'CANCELLED',
      respondedAt: back,
      reason: 'Fever · Original agent available again',
    });
    expect(h.notifier.notifyAgent.mock.calls).toEqual([
      [
        5,
        {
          type: 'cover_response',
          title: 'Cover ended',
          body: 'The original agent is back — you no longer cover that route today.',
          referenceId: req.id,
          referenceType: 'route_assignments',
        },
      ],
    ]);
  });

  it('a cover agent marked absent hands the route back', async () => {
    const { h } = scenario();
    const held = h.cover(1, 5, 'ACTIVE', { reason: 'Fever' });
    await h.dispatch.markAbsent(5, undefined, officer, NOW);
    expect(held).toMatchObject({
      status: 'CANCELLED',
      respondedAt: NOW,
      reason: 'Fever · Cover agent marked absent',
    });
  });
});

describe('Dispatch pin: what is refused, word for word', () => {
  const conflict = (msg: string) => new ConflictException(msg);

  it('one cover per agent per day: today-only, cover request and accept', async () => {
    const { h } = scenario();
    h.cover(2, 5, 'ACTIVE');
    await expect(
      h.dispatch.reassign(1, { agentId: 5, scope: 'today' }, officer, NOW),
    ).rejects.toThrow(
      conflict('D. Silva already covers a route today (one cover per day).'),
    );
    await h.dispatch.markAbsent(1, undefined, officer, NOW);
    await expect(
      h.dispatch.createCoverRequest({ routeId: 1, agentId: 5 }, officer, NOW),
    ).rejects.toThrow(
      conflict(
        "D. Silva can't cover today — absent, finished their shift, or already covering a route (one cover per day).",
      ),
    );

    const pending = h.cover(3, 5, 'PENDING', {
      expiresAt: minutesAfter(NOW, 15),
    });
    await expect(
      h.self.respondToCover(h.uid(5), pending.id, 'accept', NOW),
    ).rejects.toThrow(
      conflict('You already cover a route today (one cover per day).'),
    );
  });

  it('a second cover on the same route', async () => {
    const { h } = scenario();
    await h.dispatch.markAbsent(1, undefined, officer, NOW);
    await h.dispatch.createCoverRequest(
      { routeId: 1, agentId: 5 },
      officer,
      NOW,
    );
    await expect(
      h.dispatch.createCoverRequest({ routeId: 1, agentId: 2 }, officer, NOW),
    ).rejects.toThrow(conflict('Route 1 already has a pending cover today.'));
  });

  it('collection already started: today-only is refused; from-now-on starts tomorrow', async () => {
    const { h, perms } = scenario();
    h.record({ routeId: 1, agentId: 1, kg: 20 });
    await expect(
      h.dispatch.reassign(1, { agentId: 5, scope: 'today' }, officer, NOW),
    ).rejects.toThrow(
      conflict(
        'Route 1 has already started collecting today — reassigning it mid-route would orphan the stops already done. Try again tomorrow, or arrange a cover for the remaining stops.',
      ),
    );
    expect(h.assignments.rows).toHaveLength(4);

    const result = await h.dispatch.reassign(
      1,
      { agentId: 5, scope: 'permanent' },
      officer,
      NOW,
    );
    expect(result).toMatchObject({
      type: 'PERMANENT',
      status: 'ACTIVE',
      agentId: 5,
      validFrom: '2026-10-10',
      validTo: null,
    });
    expect(perms[0]).toMatchObject({ status: 'ACTIVE', validTo: TODAY });
    expect((await h.resolver.getAgentForRoute(1, TODAY))?.agentId).toBe(1);
    expect((await h.resolver.getAgentForRoute(1, '2026-10-10'))?.agentId).toBe(
      5,
    );
    expect(h.notifier.notifyAgent.mock.calls).toEqual([
      [
        5,
        {
          type: 'route_reassigned',
          title: 'You own Route 1 from 2026-10-10',
          body: 'S. Fernando assigned Route 1 to you from 2026-10-10.',
          referenceId: result.id,
          referenceType: 'route_assignments',
        },
      ],
      [
        1,
        {
          type: 'route_reassigned',
          title: 'Route 1 reassigned',
          body: 'Route 1 is yours until the end of today — from 2026-10-10 it belongs to D. Silva.',
          referenceId: result.id,
          referenceType: 'route_assignments',
        },
      ],
    ]);
    expect(h.audit.record.mock.calls).toEqual([
      [
        officer,
        {
          action: 'Reassigned route (permanent)',
          module: 'Dispatch',
          record: 'Route 1 → D. Silva',
          details: 'Applies from 2026-10-10',
        },
      ],
    ]);
  });

  it('a weekday clash with a route the agent already runs', async () => {
    const { h } = scenario();
    h.pattern(1, [1, 5]);
    h.pattern(2, [5]);
    await expect(
      h.dispatch.reassign(1, { agentId: 2, scope: 'permanent' }, officer, NOW),
    ).rejects.toThrow(
      conflict(
        'W. Gunaratne already runs Route 2 on 2026-10-09, the same day as Route 1. Change one of the two schedules first.',
      ),
    );
  });

  it('an absent or unavailable target, and a no-op', async () => {
    const { h } = scenario();
    h.absent(5);
    await expect(
      h.dispatch.reassign(1, { agentId: 5, scope: 'permanent' }, officer, NOW),
    ).rejects.toThrow(conflict('D. Silva is marked absent today.'));
    h.setAvailable(3, false);
    await expect(
      h.dispatch.reassign(1, { agentId: 3, scope: 'today' }, officer, NOW),
    ).rejects.toThrow(
      conflict('K. Weerasinghe is not available for assignments.'),
    );
    await expect(
      h.dispatch.reassign(1, { agentId: 1, scope: 'today' }, officer, NOW),
    ).rejects.toThrow(conflict('R. Senanayake already handles Route 1 today.'));
    await expect(
      h.dispatch.reassign(1, { agentId: 1, scope: 'permanent' }, officer, NOW),
    ).rejects.toThrow(conflict('R. Senanayake already owns Route 1.'));
  });

  it('a route not scheduled today (today-only and cover; from-now-on is allowed)', async () => {
    const { h } = scenario();
    h.pattern(1, [1]); // Mondays; today is a Friday
    const notToday = conflict(
      "Route 1 isn't scheduled today (next collection day: 12 Oct 2026), so it needs no cover or reassignment today.",
    );
    await expect(
      h.dispatch.reassign(1, { agentId: 5, scope: 'today' }, officer, NOW),
    ).rejects.toThrow(notToday);
    await expect(
      h.dispatch.createCoverRequest({ routeId: 1, agentId: 5 }, officer, NOW),
    ).rejects.toThrow(notToday);
    await expect(
      h.dispatch.reassign(1, { agentId: 5, scope: 'permanent' }, officer, NOW),
    ).resolves.toMatchObject({ type: 'PERMANENT' });
  });

  it('an unknown route or agent', async () => {
    const { h } = scenario();
    await expect(
      h.dispatch.reassign(99, { agentId: 5, scope: 'today' }, officer, NOW),
    ).rejects.toThrow(new NotFoundException('No route 99.'));
    await expect(
      h.dispatch.reassign(1, { agentId: 99, scope: 'today' }, officer, NOW),
    ).rejects.toThrow(new NotFoundException('No collection agent 99.'));
  });
});

describe("Dispatch pin: the agent app's stops", () => {
  it('keeps its keys: date, routes {id, name}, stops with every field', async () => {
    const { h } = scenario();
    h.record({ routeId: 1, kg: 12, status: 'submitted' });
    h.record({ routeId: 1, kg: 30, status: 'collected', agentId: 1 });
    h.record({ routeId: 2, kg: 9, status: 'submitted' });

    const mine = await h.self.myStops(h.uid(1), NOW);

    expect(Object.keys(mine).sort()).toEqual(['date', 'routes', 'stops']);
    expect(mine.date).toBe(TODAY);
    expect(mine.routes).toEqual([{ id: 1, name: 'Route 1' }]);
    expect(mine.stops.map((s) => Object.keys(s).sort())).toEqual([
      [
        'covering',
        'estateId',
        'estateName',
        'estateWeightKg',
        'fertilizer',
        'hasTeaPickup',
        'id',
        'routeId',
        'routeName',
        'status',
      ],
      [
        'covering',
        'estateId',
        'estateName',
        'estateWeightKg',
        'fertilizer',
        'hasTeaPickup',
        'id',
        'routeId',
        'routeName',
        'status',
      ],
    ]);
    expect(
      mine.stops.map((s) => [s.estateName, s.estateWeightKg, s.status]),
    ).toEqual([
      ['Estate 1', 12, 'submitted'],
      ['Estate 2', 30, 'collected'],
    ]);
  });
});
