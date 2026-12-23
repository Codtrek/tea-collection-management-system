import { DEMO_ESTATE_POINTS, TOWN } from './demo-estate-points';
import {
  demoKg,
  pickScenario,
  planRole,
  type ScenarioAgent,
  type ScenarioRoute,
  trail,
} from './demo-today-plan';

const estates = (routeId: number, n = 6) =>
  Array.from({ length: n }, (_, i) => ({
    id: routeId * 10 + i,
    name: `E${routeId}-${i}`,
    lat: 6.9 + i * 0.01,
    lng: 80.8 + i * 0.01,
  }));

const route = (id: number, o: Partial<ScenarioRoute> = {}): ScenarioRoute => ({
  id,
  name: `Route ${id}`,
  scheduledToday: false,
  cancelledToday: false,
  owner: { agentId: id, assignmentId: 100 + id },
  estates: estates(id),
  ...o,
});
const agent = (id: number, busyToday = false): ScenarioAgent => ({
  id,
  name: `Agent ${id}`,
  busyToday,
});

const spare = (id: number, busyToday = false): ScenarioAgent => ({
  ...agent(id, busyToday),
  name: 'N. Jayasinghe (demo)',
  spare: true,
});

describe("today's scenario: routes and agents", () => {
  it('a database seeded today (#149): the two agents seed.ts put on shift are busy, so the demo spare covers', () => {
    // agents 1 and 2 are on shift (seed.ts) and own routes 1 and 2; 3, 4 and 5 own the rest
    const routes = [1, 2, 3, 4, 5].map((id) =>
      route(id, { scheduledToday: id <= 2 }),
    );
    const seeded = [
      agent(1, true),
      agent(2, true),
      agent(3),
      agent(4),
      agent(5),
    ];
    // without the spare there is nobody left to cover: the old failure
    expect(() => pickScenario(routes, seeded)).toThrow(
      'Could not build today’s scenario',
    );
    const s = pickScenario(routes, [...seeded, spare(6)]);
    expect(s.roles.map((r) => r.route.id)).toEqual([3, 4, 5]);
    expect(s.coverAgentId).toBe(6);
  });

  it('the demo spare covers even when a seeded agent is free too', () => {
    const s = pickScenario(
      [route(1), route(2), route(3)],
      [agent(1), agent(2), agent(3), agent(7), spare(6)],
    );
    expect(s.coverAgentId).toBe(6);
    // a demo seeded before the spare existed: any free agent, as before
    expect(
      pickScenario(
        [route(1), route(2), route(3)],
        [agent(1), agent(2), agent(3), agent(7)],
      ).coverAgentId,
    ).toBe(7);
  });

  it('a busy spare with nobody else free still fails, with the fix in the message', () => {
    expect(() =>
      pickScenario(
        [route(1), route(2), route(3)],
        [agent(1), agent(2), agent(3), spare(6, true)],
      ),
    ).toThrow(/seed:demo adds its own spare agent/);
  });

  it('prefers routes that already run today, adds one-day overrides for the rest, and finds a free cover', () => {
    const s = pickScenario(
      [
        route(1),
        route(2, { scheduledToday: true }),
        route(3, { name: 'Route 3 (demo)' }),
        route(4, { scheduledToday: true }),
      ],
      [1, 2, 3, 4, 5].map((id) => agent(id)),
    );
    expect(s.roles.map((r) => [r.role, r.route.id])).toEqual([
      ['A', 2],
      ['B', 4],
      ['C', 3], // a demo route before route 1
    ]);
    expect(s.addOverrides).toEqual([3]);
    // agent 1 still holds a route, but it doesn't run today → he can cover
    expect(s.coverAgentId).toBe(1);
  });

  it('never uses a cancelled route, a route without an agent or with too few mapped estates, or a busy agent', () => {
    const s = pickScenario(
      [
        route(1, { cancelledToday: true }),
        route(2, { owner: null }),
        route(3, { estates: estates(3, 3) }),
        route(4),
        route(5),
        route(6),
        route(7), // agent 7 is busy today (fixes from the app)
      ],
      [4, 5, 6, 7, 8].map((id) => agent(id, id === 7)),
    );
    expect(s.roles.map((r) => r.route.id)).toEqual([4, 5, 6]);
    expect(s.coverAgentId).toBe(8);
  });

  it('one agent never plays two routes, and the cover runs nothing today', () => {
    // agent 1 holds routes 1 and 2; route 9 (agent 9) runs today outside the scenario
    expect(() =>
      pickScenario(
        [
          route(1),
          route(2, { owner: { agentId: 1, assignmentId: 102 } }),
          route(3),
          route(9, { scheduledToday: true, estates: [] }),
        ],
        [1, 3, 9].map((id) => agent(id)),
      ),
    ).toThrow(/three routes/);
  });
});

describe("today's scenario: stops and the GPS trail", () => {
  it('A: 6 stops (one fertilizer-only), 3 done; B: 1 of 5 done; C: 4 stops, no shift', () => {
    const a = planRole('A', estates(1));
    expect(a.stops).toHaveLength(6);
    expect(a.stops.filter((s) => s.doneMinAgo !== null)).toHaveLength(3);
    expect(a.stops.filter((s) => s.fertilizer)).toHaveLength(2);
    expect(a.stops.some((s) => s.fertilizer && !s.tea)).toBe(true);
    // a done stop with fertilizer has both done (one visit)
    expect(a.stops[1]).toMatchObject({
      tea: true,
      fertilizer: true,
      doneMinAgo: 80,
    });

    const b = planRole('B', estates(2));
    expect(b.stops).toHaveLength(5);
    expect(b.stops.filter((s) => s.doneMinAgo !== null)).toHaveLength(1);
    expect(b.lastFixMinAgo).toBe(15);

    const c = planRole('C', estates(3));
    expect(c.stops).toHaveLength(4);
    expect(c.shiftMinAgo).toBeNull();
    expect(trail(TOWN, c)).toEqual([]);
  });

  it('fixes every 2 minutes from the shift start to the latest fix, at each done stop around its visit', () => {
    const a = planRole('A', estates(1));
    const t = trail(TOWN, a);
    expect(t[0]).toEqual({ minAgo: 150, at: TOWN });
    expect(t.at(-1)!.minAgo).toBe(2);
    const gaps = t.slice(1).map((f, i) => t[i].minAgo - f.minAgo);
    expect(gaps.every((g) => g <= 2 && g > 0)).toBe(true);
    // at the first done stop (visited 120 min ago) the agent is there
    const atVisit = t.find((f) => f.minAgo === 120)!;
    expect(atVisit.at[0]).toBeCloseTo(a.stops[0].estate.lat, 6);
    expect(atVisit.at[1]).toBeCloseTo(a.stops[0].estate.lng, 6);
    // the latest fix is on the way to the next pending stop, not at it
    const last = t.at(-1)!.at;
    expect(last[0]).toBeGreaterThan(a.stops[2].estate.lat);
    expect(last[0]).toBeLessThan(a.stops[3].estate.lat);
  });

  it('demo weights are 40–180 kg and stable', () => {
    for (let id = 1; id < 400; id++) {
      expect(demoKg(id)).toBeGreaterThanOrEqual(40);
      expect(demoKg(id)).toBeLessThanOrEqual(180);
    }
    expect(demoKg(17)).toBe(demoKg(17));
  });

  it('every demo corridor has six points near Nuwara Eliya, 0.4–1.5 km apart', () => {
    const km = (a: [number, number], b: [number, number]) =>
      Math.hypot((a[0] - b[0]) * 110.6, (a[1] - b[1]) * 110.3);
    for (const { points } of Object.values(DEMO_ESTATE_POINTS)) {
      expect(points).toHaveLength(6);
      for (const p of points) expect(km(p, TOWN)).toBeLessThan(20);
      for (let i = 1; i < points.length; i++) {
        expect(km(points[i - 1], points[i])).toBeGreaterThan(0.4);
        expect(km(points[i - 1], points[i])).toBeLessThan(1.5);
      }
    }
  });
});
