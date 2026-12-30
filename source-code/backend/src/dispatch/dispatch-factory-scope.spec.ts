import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { routeRow } from '../route-management/testing/route-row';
import {
  buildHarness,
  minutesAfter,
  NOW,
  officer,
  TODAY,
} from './testing/harness';

/**
 * Multi-factory separation of dispatch (F3). Factory 1 has routes 1–4 and agents 1–4; factory 2
 * has route 5 and agent 5 (user 15). Another factory's route, agent, estate or cover answers 404,
 * the same as a missing one, and nothing is written.
 */
function twoFactories() {
  const h = buildHarness();
  h.routes.seed(routeRow({ id: 5, factoryId: 2, name: 'Route of B' }));
  [0, 1, 2, 3, 4, 5, 6].forEach((weekday) =>
    h.weekdayRows.seed({ routeId: 5, weekday }),
  );
  h.agentRows.rows.find((a) => a.id === 5)!.factoryId = 2;
  return h;
}

const officerB = { ...officer, factoryId: 2 };

describe('dispatch is separated by factory (F3)', () => {
  it("the board lists only the caller's factory's routes, agents and covers", async () => {
    const h = twoFactories();
    h.permanent(1, 1);
    h.permanent(5, 5);
    h.cover(1, 2, 'DECLINED');

    const a = await h.dispatch.board(1, NOW);
    expect(a.routes.map((r) => r.routeId)).toEqual([1, 2, 3, 4]);
    expect(a.agents.map((x) => x.agentId)).not.toContain(5);
    expect(a.coverRequests).toHaveLength(1);

    const b = await h.dispatch.board(2, NOW);
    expect(b.routes.map((r) => r.routeId)).toEqual([5]);
    expect(b.agents.map((x) => x.agentId)).toEqual([5]);
    expect(b.coverRequests).toEqual([]);
    expect(b.missedCheckins.map((m) => m.agentId)).toEqual([5]);
  });

  it("missed check-ins name only the caller's factory's agents", async () => {
    const h = twoFactories();
    h.permanent(1, 1);
    h.permanent(5, 5);
    expect(
      (await h.dispatch.missedCheckins(2, NOW)).map((m) => m.agentId),
    ).toEqual([5]);
  });

  it("another factory's route is 404 for candidates, its agent and its schedule check", async () => {
    const h = twoFactories();
    await expect(h.dispatch.candidates(1, 2, NOW)).rejects.toThrow(
      new NotFoundException('No route 1.'),
    );
    await expect(h.dispatch.agentForRoute(1, TODAY, 2)).rejects.toThrow(
      NotFoundException,
    );
    await expect(h.dispatch.requireRoute(5, 1)).rejects.toThrow(
      NotFoundException,
    );
  });

  it("cover candidates are the route's own factory's agents only", async () => {
    const h = twoFactories();
    h.permanent(1, 1);
    const ids = (await h.dispatch.candidates(1, 1, NOW)).map((c) => c.agentId);
    expect(ids).toEqual(expect.arrayContaining([2, 3, 4]));
    expect(ids).not.toContain(5);
  });

  it("marking another factory's agent absent or available is 404 and writes nothing", async () => {
    const h = twoFactories();
    await expect(
      h.dispatch.markAbsent(1, 'sick', officerB, NOW),
    ).rejects.toThrow(new NotFoundException('No collection agent 1.'));
    await expect(h.dispatch.markAvailable(1, officerB, NOW)).rejects.toThrow(
      NotFoundException,
    );
    expect(h.dayStatus.rows).toEqual([]);
    expect(h.attendanceRows.rows).toEqual([]);
    expect(h.audit.record).not.toHaveBeenCalled();
  });

  it('a portal write without a factory is refused', async () => {
    const h = twoFactories();
    const noFactory = { name: officer.name, role: officer.role, sub: 1 };
    await expect(
      h.dispatch.markAbsent(1, undefined, noFactory, NOW),
    ).rejects.toThrow(ForbiddenException);
  });

  it("a cover request or reassignment naming another factory's route or agent is 404", async () => {
    const h = twoFactories();
    h.permanent(1, 1);
    h.permanent(5, 5);
    const before = h.assignments.rows.length;

    await expect(
      h.dispatch.createCoverRequest({ routeId: 1, agentId: 5 }, officer, NOW),
    ).rejects.toThrow(new NotFoundException('No collection agent 5.'));
    await expect(
      h.dispatch.createCoverRequest({ routeId: 1, agentId: 2 }, officerB, NOW),
    ).rejects.toThrow(new NotFoundException('No route 1.'));
    for (const scope of ['today', 'permanent'] as const) {
      await expect(
        h.dispatch.reassign(5, { agentId: 1, scope }, officerB, NOW),
      ).rejects.toThrow(new NotFoundException('No collection agent 1.'));
      await expect(
        h.dispatch.reassign(1, { agentId: 5, scope }, officerB, NOW),
      ).rejects.toThrow(new NotFoundException('No route 1.'));
    }
    expect(h.assignments.rows).toHaveLength(before);
  });

  it("an estate's route agent needs the factory's approved or suspended link", async () => {
    const h = twoFactories();
    h.permanent(1, 1);
    h.estates.seed({
      id: 7,
      name: 'Hilltop Estate',
      routeId: 1,
      routeName: 'Route 1',
      selfDelivery: false,
    } as never);
    h.estateLinks.seed(
      { estateId: 7, factoryId: 1, status: 'approved' } as never,
      { estateId: 7, factoryId: 2, status: 'rejected' } as never,
    );
    await expect(h.dispatch.routeAgentForEstate(7, TODAY, 2)).rejects.toThrow(
      new NotFoundException('No estate 7.'),
    );
    expect(await h.dispatch.routeAgentForEstate(7, TODAY, 1)).toMatchObject({
      routeId: 1,
      agent: { agentId: 1 },
    });
  });

  it("an agent can't answer another factory's cover, and stops list only his factory's routes", async () => {
    const h = twoFactories();
    const cover = h.cover(1, 5, 'PENDING');
    await expect(
      h.self.respondToCover(15, cover.id, 'accept', NOW),
    ).rejects.toThrow(NotFoundException);
    expect(cover.status).toBe('PENDING');

    // even a stray assignment can't put another factory's route on his phone
    h.permanent(1, 5);
    const stops = await h.self.myStops(15, NOW);
    expect(stops.routes.map((r) => r.id)).toEqual([]);
  });

  it("a request only expires its own factory's stale covers", async () => {
    const h = twoFactories();
    const coverA = h.cover(1, 2, 'PENDING', {
      expiresAt: minutesAfter(NOW, -5),
    });
    const coverB = h.cover(5, 5, 'PENDING', {
      expiresAt: minutesAfter(NOW, -5),
    });
    await h.dispatch.board(2, NOW);
    expect([coverA.status, coverB.status]).toEqual(['PENDING', 'EXPIRED']);
  });

  it('the cover sweep runs per factory: one failing factory does not stop the others', async () => {
    const h = twoFactories();
    // factory 1's stale cover can't be changed (it fails the way a locked row would)
    Object.freeze(
      h.cover(1, 2, 'PENDING', { expiresAt: minutesAfter(NOW, -5) }),
    );
    const coverB = h.cover(5, 5, 'PENDING', {
      expiresAt: minutesAfter(NOW, -5),
    });
    const warn = jest.fn();
    expect(await h.resolver.expireStalePerFactory(NOW, warn)).toBe(1);
    expect(coverB.status).toBe('EXPIRED');
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('Cover sweep failed for factory #1:'),
    );
  });
});
