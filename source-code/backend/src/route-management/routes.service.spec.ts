import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { NOW, TODAY } from '../dispatch/testing/harness';
import { buildRoutesHarness, manager } from './testing/routes-harness';

const TOMORROW = '2026-10-10';
const otherFactory = { ...manager, name: 'Other', factoryId: 2 };

describe('RoutesService (Routes-Addendum)', () => {
  describe('details and codes', () => {
    it('creates a route with days and a code unique in the factory', async () => {
      const h = buildRoutesHarness();
      const r = await h.service.create(
        manager,
        {
          name: 'Hill Side',
          code: ' hs 1 ',
          area: 'Upper Kandapola',
          weekdays: [5, 1, 1],
        },
        NOW,
      );
      expect(r).toMatchObject({
        code: 'HS-1',
        name: 'Hill Side',
        area: 'Upper Kandapola',
        status: 'active',
        weekdays: [1, 5],
        estateCount: 0,
        agent: null,
      });
      expect(h.audit.record).toHaveBeenCalledWith(
        manager,
        expect.objectContaining({
          action: 'Created route',
          module: 'Routes',
          recordHref: `/routes/${r.id}`,
        }),
      );
      await expect(
        h.service.create(manager, { name: 'Again', code: 'hs-1' }, NOW),
      ).rejects.toThrow(
        new ConflictException('Code HS-1 is already used by Hill Side.'),
      );
      // another factory may use the same code
      await expect(
        h.service.create(otherFactory, { name: 'Theirs', code: 'HS-1' }, NOW),
      ).resolves.toMatchObject({ code: 'HS-1' });
    });

    it('suggests a free code when none is typed, and refuses a bad one', async () => {
      const h = buildRoutesHarness();
      // harness routes are "Route 1".."Route 4" with codes R1..R4
      // the next free R<n>, whatever the name says
      await expect(
        h.service.create(manager, { name: 'Route 4' }, NOW),
      ).resolves.toMatchObject({ code: 'R5' });
      await expect(h.service.nextCode(manager)).resolves.toEqual({
        code: 'R6',
      });
      await expect(
        h.service.create(manager, { name: 'E2E Hill Side 2' }, NOW),
      ).resolves.toMatchObject({ code: 'R6' });
      // another factory counts its own codes only (its one route is R9)
      await expect(h.service.nextCode(otherFactory)).resolves.toEqual({
        code: 'R10',
      });
      await expect(
        h.service.create(manager, { name: 'X', code: 'r#1' }, NOW),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        h.service.create(manager, { name: '  ' }, NOW),
      ).rejects.toThrow('Give the route a name.');
    });

    it('a rename changes the name estates show, never the names stored on past collections', async () => {
      const h = buildRoutesHarness();
      h.onRoute(1, [11]);
      const past = h.record({
        routeId: 1,
        kg: 40,
        status: 'collected',
        date: '2026-10-01',
      });
      await h.service.update(manager, 1, { name: 'Lakeside' }, NOW);
      expect(h.estates.rows.find((e) => e.id === 11)?.routeName).toBe(
        'Lakeside',
      );
      expect(past.routeName).toBe('Route 1');
      expect(h.audit.record).toHaveBeenCalledWith(
        manager,
        expect.objectContaining({
          action: 'Edited route',
          before: expect.objectContaining({ name: 'Route 1' }) as object,
          after: expect.objectContaining({ name: 'Lakeside' }) as object,
        }),
      );
    });

    it('changing the days goes through the schedule guard (no clash for its agent)', async () => {
      const h = buildRoutesHarness();
      h.permanent(1, 1);
      h.permanent(2, 1);
      h.pattern(1, [1]);
      h.pattern(2, [3]);
      await expect(
        h.service.update(manager, 1, { weekdays: [3] }, NOW),
      ).rejects.toThrow(ConflictException);
      await expect(
        h.service.update(manager, 1, { weekdays: [4] }, NOW),
      ).resolves.toMatchObject({ weekdays: [4] });
    });
  });

  describe('factory isolation', () => {
    it("factory 1 can neither see nor change factory 2's route", async () => {
      const h = buildRoutesHarness();
      expect((await h.service.list(manager, {}, NOW)).map((r) => r.id)).toEqual(
        [1, 2, 3, 4],
      );
      const notFound = new NotFoundException('No route 9.');
      await expect(h.service.detail(manager, 9, NOW)).rejects.toThrow(notFound);
      await expect(
        h.service.update(manager, 9, { name: 'Mine' }, NOW),
      ).rejects.toThrow(notFound);
      await expect(h.service.archive(manager, 9, 'x', NOW)).rejects.toThrow(
        notFound,
      );
      await expect(
        h.service.assignAgent(manager, 9, { agentId: 1 }, NOW),
      ).rejects.toThrow(notFound);
      expect(
        (await h.service.list(otherFactory, {}, NOW)).map((r) => r.id),
      ).toEqual([9]);
    });
  });

  describe('agent', () => {
    it('replacing the agent needs a reason; the first agent does not', async () => {
      const h = buildRoutesHarness();
      await expect(
        h.service.assignAgent(manager, 1, { agentId: 5 }, NOW),
      ).resolves.toMatchObject({ agent: { agentId: 5, since: TODAY } });
      await expect(
        h.service.assignAgent(manager, 1, { agentId: 3 }, NOW),
      ).rejects.toThrow('Give a reason for replacing the route’s agent.');
    });

    it('once collecting has started, the new agent shows as from tomorrow', async () => {
      const h = buildRoutesHarness();
      h.permanent(1, 1);
      h.record({ routeId: 1, agentId: 1, kg: 10 });
      const r = await h.service.assignAgent(
        manager,
        1,
        { agentId: 5, reason: 'Rotation' },
        NOW,
      );
      expect(r.agent).toMatchObject({ agentId: 1 });
      expect(r.nextAgent).toMatchObject({
        agentId: 5,
        since: TOMORROW,
        startsLater: true,
      });
    });

    it("the agent's route history keeps the old assignment, with its end date", async () => {
      const h = buildRoutesHarness();
      h.permanent(1, 1, { validFrom: '2026-03-01' });
      h.permanent(2, 1, { validFrom: '2026-05-01' });
      h.pattern(1, [1]);
      h.pattern(2, [3]);
      await h.service.assignAgent(
        manager,
        1,
        { agentId: 5, reason: 'Rotation' },
        NOW,
      );

      const first = await h.service.agentRoutes(manager, 1, {}, NOW);
      expect(first?.current.map((r) => [r.code, r.since])).toEqual([
        ['R2', '2026-05-01'],
      ]);
      expect(
        first?.history.map((a) => [
          a.routeCode,
          a.type,
          a.validFrom,
          a.validTo,
        ]),
      ).toEqual([
        ['R2', 'PERMANENT', '2026-05-01', null],
        ['R1', 'PERMANENT', '2026-03-01', '2026-10-08'],
      ]);
      const second = await h.service.agentRoutes(manager, 5, {}, NOW);
      expect(second?.current.map((r) => r.code)).toEqual(['R1']);
      expect(await h.service.agentRoutes(manager, 99, {}, NOW)).toBeNull();
    });

    it("the agent's history says how each route ended: replaced (the new row's reason) or removed (the audit's)", async () => {
      const h = buildRoutesHarness();
      h.permanent(1, 1, { validFrom: '2026-03-01' });
      h.permanent(2, 1, { validFrom: '2026-05-01' });
      h.pattern(1, [1]);
      h.pattern(2, [3]);
      await h.service.assignAgent(
        manager,
        1,
        { agentId: 5, reason: 'Rotation' },
        NOW,
      );
      await h.service.unassignAgent(manager, 2, 'Route split in two', NOW);

      const history = (await h.service.agentRoutes(manager, 1, {}, NOW))!
        .history;
      const replacement = (await h.service.agentRoutes(manager, 5, {}, NOW))!
        .history[0];
      expect(
        Object.fromEntries(history.map((a) => [a.routeCode, a.endedBy])),
      ).toEqual({
        R1: {
          kind: 'replaced',
          agentName: replacement.agentName,
          reason: 'Rotation',
        },
        R2: { kind: 'removed', reason: 'Route split in two' },
      });
      // the replacement's reason is stored once, on its own row
      expect(replacement).toMatchObject({ reason: 'Rotation', endedBy: null });
      expect(h.audit.record).toHaveBeenCalledWith(
        manager,
        expect.objectContaining({
          action: 'Unassigned route agent',
          before: { assignmentIds: [history[0].id] },
        }),
      );
    });

    it("never answers for another factory's agent", async () => {
      const h = buildRoutesHarness();
      h.registerAgent(6, 'Other Factory Agent');
      h.agentRows.rows.find((r) => r.id === 6)!.factoryId = 2;
      h.permanent(9, 6, { validFrom: '2026-03-01' });
      // factory 1 can't tell he exists
      expect(await h.service.agentRoutes(manager, 6, {}, NOW)).toBeNull();
      // his own factory sees him and his route
      const own = await h.service.agentRoutes(otherFactory, 6, {}, NOW);
      expect(own?.current.map((r) => r.id)).toEqual([9]);
    });
  });

  describe('archive', () => {
    it('lists what blocks it', async () => {
      const h = buildRoutesHarness();
      h.onRoute(1, [11]);
      h.fertilizer(11, 1, 'Ready for dispatch');
      await expect(
        h.service.archive(manager, 1, 'Merged', NOW),
      ).rejects.toMatchObject({
        response: {
          code: 'ROUTE_ARCHIVE_BLOCKED',
          message: "Route 1 can't be archived yet.",
          blockers: [
            '1 estate is still on this route. Move it to another route first.',
            '1 fertilizer request on this route is not delivered yet.',
          ],
        },
      });
    });

    it('releases the agent, keeps the history, and can be restored', async () => {
      const h = buildRoutesHarness();
      const own = h.permanent(3, 3, { validFrom: '2026-02-01' });
      await expect(h.service.archive(manager, 3, ' ', NOW)).rejects.toThrow(
        'Give a reason for archiving the route.',
      );
      const r = await h.service.archive(manager, 3, 'Merged into Route 2', NOW);
      expect(r).toMatchObject({ status: 'archived', agent: null });
      expect(own).toMatchObject({
        validFrom: '2026-02-01',
        validTo: '2026-10-08',
      });
      expect(r.history).toHaveLength(1);
      await expect(
        h.service.update(manager, 3, { name: 'x' }, NOW),
      ).rejects.toThrow('Route 3 is archived. Restore it before editing it.');
      await expect(
        h.stops.setStops(manager, 3, { estateIds: [] }, NOW),
      ).rejects.toThrow(
        'Route 3 is archived. Restore it before changing its stops.',
      );
      expect(
        (await h.service.list(manager, { status: 'active' }, NOW)).map(
          (x) => x.id,
        ),
      ).toEqual([1, 2, 4]);
      await expect(h.service.restore(manager, 3, NOW)).resolves.toMatchObject({
        status: 'active',
        archivedAt: null,
      });
    });
  });

  describe("the editor's agent picker", () => {
    it("lists the factory's active agents with their routes and days, nothing more", async () => {
      const h = buildRoutesHarness();
      h.pattern(1, [1, 3]);
      h.permanent(1, 1);
      h.permanent(2, 1);
      h.pattern(2, [5]);
      h.permanent(3, 2, { validFrom: TOMORROW });
      const list = await h.service.agents(manager, NOW);
      expect(list.map((a) => a.agentId).sort()).toEqual([1, 2, 3, 4, 5]);
      const first = list.find((a) => a.agentId === 1)!;
      expect(Object.keys(first).sort()).toEqual([
        'agentId',
        'employeeId',
        'name',
        'routes',
      ]);
      expect(first).toEqual({
        agentId: 1,
        employeeId: 'EMP-0001',
        name: 'R. Senanayake',
        routes: [
          {
            id: 1,
            code: 'R1',
            name: 'Route 1',
            weekdays: [1, 3],
            startsLater: false,
          },
          {
            id: 2,
            code: 'R2',
            name: 'Route 2',
            weekdays: [5],
            startsLater: false,
          },
        ],
      });
      expect(list.find((a) => a.agentId === 2)!.routes).toEqual([
        expect.objectContaining({ id: 3, startsLater: true }),
      ]);
      for (const a of list) {
        expect(Object.keys(a).sort()).toEqual([
          'agentId',
          'employeeId',
          'name',
          'routes',
        ]);
      }
    });

    it("never returns another factory's agents, or anyone not an Active agent", async () => {
      const h = buildRoutesHarness();
      h.registerAgent(6, 'Other Factory Agent');
      h.agentRows.rows.find((r) => r.id === 6)!.factoryId = 2;
      h.registerAgent(7, 'Suspended Agent');
      h.employeeRows.rows.find((r) => r.id === 7)!.status = 'Suspended';
      h.registerAgent(8, 'Now a driver');
      h.employeeRows.rows.find((r) => r.id === 8)!.role = 'Driver';
      const a = await h.service.agents(manager, NOW);
      expect(a.map((x) => x.agentId).sort()).toEqual([1, 2, 3, 4, 5]);
      const b = await h.service.agents(otherFactory, NOW);
      expect(b.map((x) => x.name)).toEqual(['Other Factory Agent']);
    });

    it('skips archived routes', async () => {
      const h = buildRoutesHarness();
      h.permanent(4, 3);
      h.routes.rows.find((r) => r.id === 4)!.status = 'archived';
      const list = await h.service.agents(manager, NOW);
      expect(list.find((a) => a.agentId === 3)!.routes).toEqual([]);
    });
  });
});
