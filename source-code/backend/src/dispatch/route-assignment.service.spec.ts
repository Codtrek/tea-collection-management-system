import { ConflictException, NotFoundException } from '@nestjs/common';
import type { RouteEntity } from '../estates/route.entity';
import {
  buildRoutesHarness,
  manager,
} from '../route-management/testing/routes-harness';
import type { AgentInfo } from './agent-directory.service';
import { NOW, officer, TODAY } from './testing/harness';

const TOMORROW = '2026-10-10';

function setup() {
  const h = buildRoutesHarness();
  const route = (id: number) =>
    h.routes.rows.find((r) => r.id === id) as RouteEntity;
  const agent = async (id: number) => (await h.directory.byId(id)) as AgentInfo;
  return { h, route, agent };
}

describe('RouteAssignmentService (Routes-Addendum §3)', () => {
  it('once collecting has started, a new primary starts tomorrow: today stays with the old one', async () => {
    const { h, route, agent } = setup();
    const old = h.permanent(1, 1);
    h.record({ routeId: 1, agentId: 1, kg: 20 });

    const saved = await h.assigner.assignPrimary(
      route(1),
      await agent(5),
      manager,
      { whenStarted: 'tomorrow', reason: 'Shorter walk', module: 'Routes' },
      NOW,
    );

    expect(old).toMatchObject({ status: 'ACTIVE', validTo: TODAY });
    expect(saved).toMatchObject({
      type: 'PERMANENT',
      status: 'ACTIVE',
      validFrom: TOMORROW,
      validTo: null,
      reason: 'Shorter walk',
      factoryId: 1,
      createdByUserId: 502,
    });
    expect((await h.resolver.getAgentForRoute(1, TODAY))?.agentId).toBe(1);
    expect((await h.resolver.getAgentForRoute(1, TOMORROW))?.agentId).toBe(5);
    expect(h.notifier.notifyAgent).toHaveBeenNthCalledWith(
      1,
      5,
      expect.objectContaining({ title: `You own Route 1 from ${TOMORROW}` }),
    );
    expect(h.notifier.notifyAgent).toHaveBeenNthCalledWith(
      2,
      1,
      expect.objectContaining({
        body: `Route 1 is yours until the end of today — from ${TOMORROW} it belongs to D. Silva.`,
      }),
    );
    expect(h.audit.record).toHaveBeenCalledWith(
      manager,
      expect.objectContaining({
        action: 'Reassigned route (permanent)',
        module: 'Routes',
        details: `Applies from ${TOMORROW}`,
        reason: 'Shorter walk',
      }),
    );
  });

  it('a second change the same day replaces the one waiting for tomorrow (never two open primaries)', async () => {
    const { h, route, agent } = setup();
    h.permanent(1, 1);
    h.record({ routeId: 1, agentId: 1, kg: 20 });
    const first = await h.assigner.assignPrimary(
      route(1),
      await agent(5),
      manager,
      { whenStarted: 'tomorrow' },
      NOW,
    );
    await h.assigner.assignPrimary(
      route(1),
      await agent(3),
      manager,
      { whenStarted: 'tomorrow', reason: 'Changed my mind' },
      NOW,
    );
    expect(first.status).toBe('CANCELLED');
    const open = h.assignments.rows.filter(
      (a) =>
        a.type === 'PERMANENT' && a.status === 'ACTIVE' && a.validTo === null,
    );
    expect(open.map((a) => a.agentId)).toEqual([3]);
  });

  it("'refuse' keeps Dispatch's rule: no change once collecting has started", async () => {
    const { h, route, agent } = setup();
    h.permanent(1, 1);
    h.record({ routeId: 1, agentId: 1, kg: 20 });
    await expect(
      h.assigner.assignPrimary(
        route(1),
        await agent(5),
        officer,
        { whenStarted: 'refuse' },
        NOW,
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('an agent may not run two routes on the same weekday', async () => {
    const { h, route, agent } = setup();
    h.permanent(2, 2);
    h.pattern(1, [2, 5]);
    h.pattern(2, [5]);
    await expect(
      h.assigner.assignPrimary(
        route(1),
        await agent(2),
        manager,
        { whenStarted: 'tomorrow' },
        NOW,
      ),
    ).rejects.toThrow('W. Gunaratne already runs Route 2 on 2026-10-09');
    h.pattern(2, [1]);
    await expect(
      h.assigner.assignPrimary(
        route(1),
        await agent(2),
        manager,
        { whenStarted: 'tomorrow' },
        NOW,
      ),
    ).resolves.toMatchObject({ agentId: 2 });
  });

  it("never gives a route to another factory's agent", async () => {
    const { h, route, agent } = setup();
    h.agentRows.rows.find((a) => a.id === 5)!.factoryId = 2;
    await expect(
      h.assigner.assignPrimary(
        route(1),
        await agent(5),
        manager,
        { whenStarted: 'tomorrow' },
        NOW,
      ),
    ).rejects.toThrow(new NotFoundException('No collection agent 5.'));
    await expect(
      h.assigner.coverToday(route(1), await agent(5), officer, NOW),
    ).rejects.toThrow(NotFoundException);
  });

  it('ending the primary closes it today, or tomorrow once collecting; covers given stay', async () => {
    const { h, route } = setup();
    const own = h.permanent(1, 1);
    const cover = h.cover(1, 4, 'ACTIVE');
    h.record({ routeId: 1, agentId: 4, kg: 10 });
    const from = await h.assigner.endPrimary(
      route(1),
      manager,
      { reason: 'Agent left' },
      NOW,
    );
    expect(from).toBe(TOMORROW);
    expect(own).toMatchObject({ status: 'ACTIVE', validTo: TODAY });
    expect(cover.status).toBe('ACTIVE');
    expect(
      await h.assigner.endPrimary(route(1), manager, { reason: 'again' }, NOW),
    ).toBeNull();
  });

  it('a history row is never rewritten by a later change, only closed', async () => {
    const { h, route, agent } = setup();
    const own = h.permanent(1, 1, { validFrom: '2026-03-01' });
    await h.assigner.assignPrimary(
      route(1),
      await agent(5),
      manager,
      { whenStarted: 'tomorrow', reason: 'Rotation' },
      NOW,
    );
    expect(own).toMatchObject({
      agentId: 1,
      routeId: 1,
      validFrom: '2026-03-01',
      validTo: '2026-10-08',
      reason: null,
      createdBy: 'test',
    });
  });
});
