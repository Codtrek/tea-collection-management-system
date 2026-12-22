/**
 * The pure part of `npm run seed:demo:today` (demo-today.ts writes the rows): which three routes
 * play today's scenario and who drives them, which stops are done, and the GPS trail an agent
 * leaves between them. Tested in demo-today-plan.spec.ts.
 *
 *   A — on route: 6 stops (5 tea + 1 fertilizer-only), 3 done; last fix 2 min ago.
 *   B — covered: the owner is absent, an agent with no route today covers it; just started,
 *       1 of 5 done; last fix 15 min ago (a faded marker).
 *   C — not started: 4 stops, no shift, no fix (the "hasn't started a shift" warning).
 */
import type { LatLng } from './demo-estate-points';

export interface ScenarioRoute {
  id: number;
  name: string;
  /** runs today by its weekly pattern (an existing ADD override counts too) */
  scheduledToday: boolean;
  /** an existing CANCEL override for today — never used */
  cancelledToday: boolean;
  /** the open PERMANENT assignment holding it today */
  owner: { agentId: number; assignmentId: number } | null;
  /** its demo estates with coordinates, in road order */
  estates: { id: number; name: string; lat: number; lng: number }[];
}

export interface ScenarioAgent {
  id: number;
  name: string;
  /** has a day status or GPS fixes today that this command didn't make (the app, seed:today-pings) */
  busyToday: boolean;
  /** the demo's own spare agent (seed:demo's DEMO_SPARE_AGENT): preferred as the cover */
  spare?: boolean;
}

export type Role = 'A' | 'B' | 'C';

export interface Scenario {
  roles: { role: Role; route: ScenarioRoute; ownerId: number }[];
  /** agent covering route B */
  coverAgentId: number;
  /** routes that need a one-day ADD override to run today */
  addOverrides: number[];
}

export const STOPS_NEEDED = 4;

/**
 * Three routes with different owners, none busy today and none holding another route that runs
 * today (an absence or a second route would change more than the scenario), plus a cover agent
 * who runs nothing today. Prefers routes that already run today, then demo routes, then by id.
 */
export function pickScenario(
  routes: ScenarioRoute[],
  agents: ScenarioAgent[],
): Scenario {
  const busy = new Set(agents.filter((a) => a.busyToday).map((a) => a.id));
  const usable = routes
    .filter(
      (r) =>
        r.owner !== null &&
        !r.cancelledToday &&
        r.estates.length >= STOPS_NEEDED &&
        !busy.has(r.owner.agentId),
    )
    .sort(
      (a, b) =>
        Number(b.scheduledToday) - Number(a.scheduledToday) ||
        Number(b.name.includes('(demo)')) - Number(a.name.includes('(demo)')) ||
        a.id - b.id,
    );
  for (let i = 0; i < usable.length; i++)
    for (let j = i + 1; j < usable.length; j++)
      for (let k = j + 1; k < usable.length; k++) {
        const chosen = [usable[i], usable[j], usable[k]];
        const owners = chosen.map((r) => r.owner!.agentId);
        if (new Set(owners).size < 3) continue;
        const running = new Set([
          ...routes.filter((r) => r.scheduledToday && !r.cancelledToday),
          ...chosen,
        ]);
        const holdsOther = (agentId: number, except: number) =>
          [...running].some(
            (r) => r.id !== except && r.owner?.agentId === agentId,
          );
        if (chosen.some((r) => holdsOther(r.owner!.agentId, r.id))) continue;
        const free = agents.filter(
          (a) =>
            !busy.has(a.id) &&
            !owners.includes(a.id) &&
            ![...running].some((r) => r.owner?.agentId === a.id),
        );
        // the demo's spare first: then who seed.ts put on shift today doesn't matter
        const cover = free.find((a) => a.spare) ?? free[0];
        if (!cover) continue;
        return {
          roles: (['A', 'B', 'C'] as Role[]).map((role, n) => ({
            role,
            route: chosen[n],
            ownerId: owners[n],
          })),
          coverAgentId: cover.id,
          addOverrides: chosen
            .filter((r) => !r.scheduledToday)
            .map((r) => r.id),
        };
      }
  throw new Error(
    'Could not build today’s scenario: it needs three routes with a permanent agent each (different agents, ' +
      `none already active today) with at least ${STOPS_NEEDED} demo estates on the map, and one more agent with no ` +
      'route today to cover (seed:demo adds its own spare agent for this; a demo seeded before it has none: ' +
      'run npm run seed:demo:reset then npm run seed:demo). Agents with a status or GPS fixes today from the app ' +
      'or seed:today-pings are left alone.',
  );
}

export interface PlannedStop {
  estate: ScenarioRoute['estates'][number];
  /** a tea collection request at this estate */
  tea: boolean;
  /** a fertilizer delivery at this estate */
  fertilizer: boolean;
  /** minutes before now it was visited; null = still pending */
  doneMinAgo: number | null;
}

export interface RolePlan {
  stops: PlannedStop[];
  /** minutes before now the shift started; null = not started */
  shiftMinAgo: number | null;
  /** minutes before now of the latest fix; null = none */
  lastFixMinAgo: number | null;
}

/** The stops along the road, in order: the agent works outwards from town. */
export function planRole(
  role: Role,
  estates: ScenarioRoute['estates'],
): RolePlan {
  const stop = (
    i: number,
    tea: boolean,
    fertilizer: boolean,
    doneMinAgo: number | null = null,
  ): PlannedStop => ({ estate: estates[i], tea, fertilizer, doneMinAgo });
  if (role === 'A') {
    if (estates.length < 6) {
      // too few estates for the fertilizer-only stop: deliver at the 2nd tea stop instead
      return {
        shiftMinAgo: 150,
        lastFixMinAgo: 2,
        stops: estates
          .slice(0, 5)
          .map((_, i) =>
            stop(i, true, i === 1 || i === 3, [120, 80, 40][i] ?? null),
          ),
      };
    }
    return {
      shiftMinAgo: 150,
      lastFixMinAgo: 2,
      stops: [
        stop(0, true, false, 120),
        stop(1, true, true, 80), // tea and fertilizer, both done
        stop(2, true, false, 40),
        stop(3, true, false),
        stop(4, true, false),
        stop(5, false, true), // fertilizer only
      ],
    };
  }
  if (role === 'B') {
    return {
      shiftMinAgo: 60,
      lastFixMinAgo: 15,
      stops: estates
        .slice(0, 5)
        .map((_, i) => stop(i, true, i === 3, i === 0 ? 35 : null)),
    };
  }
  return {
    shiftMinAgo: null,
    lastFixMinAgo: null,
    stops: estates.slice(0, 4).map((_, i) => stop(i, true, i === 2)),
  };
}

const lerp = (a: LatLng, b: LatLng, t: number): LatLng => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
];

/** Minutes an agent spends at a stop (the trail pauses there). */
const DWELL_MIN = 3;

/**
 * GPS fixes every `everyMin` minutes from the start of the shift to the latest fix: from `origin`
 * to each done stop in turn (pausing there), then part of the way to the next pending stop.
 * Straight lines between points — demo data, the map labels its paths "approximate" anyway.
 * Returns minutes-ago (descending: oldest first) with the position.
 */
export function trail(
  origin: LatLng,
  plan: RolePlan,
  everyMin = 2,
): { minAgo: number; at: LatLng }[] {
  if (plan.shiftMinAgo === null || plan.lastFixMinAgo === null) return [];
  const done = plan.stops
    .filter((s) => s.doneMinAgo !== null)
    .sort((a, b) => b.doneMinAgo! - a.doneMinAgo!);
  const next = plan.stops.find((s) => s.doneMinAgo === null);
  const pt = (s: PlannedStop): LatLng => [s.estate.lat, s.estate.lng];
  // waypoints as [minutes ago, position], oldest first
  const way: [number, LatLng][] = [[plan.shiftMinAgo, origin]];
  for (const s of done) {
    way.push(
      [s.doneMinAgo! + DWELL_MIN, pt(s)],
      [s.doneMinAgo! - DWELL_MIN, pt(s)],
    );
  }
  const last = way[way.length - 1][1];
  way.push([plan.lastFixMinAgo, next ? lerp(last, pt(next), 0.45) : last]);

  const out: { minAgo: number; at: LatLng }[] = [];
  const position = (m: number): LatLng => {
    for (let i = 1; i < way.length; i++) {
      const [m0, p0] = way[i - 1];
      const [m1, p1] = way[i];
      if (m <= m0 && m >= m1)
        return m0 === m1 ? p1 : lerp(p0, p1, (m0 - m) / (m0 - m1));
    }
    return way[way.length - 1][1];
  };
  for (let m = plan.shiftMinAgo; m > plan.lastFixMinAgo; m -= everyMin)
    out.push({ minAgo: m, at: position(m) });
  out.push({ minAgo: plan.lastFixMinAgo, at: position(plan.lastFixMinAgo) });
  return out;
}

/** A plausible estate weight for the demo (40–180 kg), stable per estate. */
export const demoKg = (estateId: number) => 40 + ((estateId * 37) % 141);
