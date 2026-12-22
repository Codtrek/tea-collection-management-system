import { addDays } from '../dispatch/dispatch-map';

/**
 * The Routes rules that need no database (Routes-Addendum). The services gather the facts and
 * ask these; nothing else decides them.
 */

/**
 * When a route change takes effect: today, or tomorrow once anyone has collected on the route
 * today (a change mid-route would split the day's work between two plans).
 */
export function effectiveDate(
  today: string,
  collectingStarted: boolean,
): string {
  return collectingStarted ? addDays(today, 1) : today;
}

export interface StopEstate {
  id: number;
  name: string;
  routeId: number | null;
  routeName: string | null;
  routeStopOrder: number | null;
}

export interface StopPlan {
  /** The route's stops after the change, in order. */
  stops: number[];
  /** On no route before. */
  added: StopEstate[];
  /** On another route before: they leave it. */
  moved: StopEstate[];
  /** On this route before, not in the new list. */
  removed: StopEstate[];
  /** Same estates as before in a different order. */
  reordered: boolean;
}

/**
 * Compare a route's stops now with the list the user saved. `estates` must hold every estate in
 * `next` and every estate on the route now. Throws on a repeated estate.
 */
export function planStops(
  routeId: number,
  next: number[],
  estates: StopEstate[],
): StopPlan {
  if (new Set(next).size !== next.length) {
    throw new RangeError('An estate appears twice in the stop list.');
  }
  const byId = new Map(estates.map((e) => [e.id, e]));
  const current = estates
    .filter((e) => e.routeId === routeId)
    .sort((a, b) => (a.routeStopOrder ?? 0) - (b.routeStopOrder ?? 0));
  const wanted = new Set(next);
  const added: StopEstate[] = [];
  const moved: StopEstate[] = [];
  for (const id of next) {
    const e = byId.get(id);
    if (!e) throw new RangeError(`Estate ${id} is not known.`);
    if (e.routeId === null) added.push(e);
    else if (e.routeId !== routeId) moved.push(e);
  }
  const removed = current.filter((e) => !wanted.has(e.id));
  const kept = next.filter((id) => byId.get(id)?.routeId === routeId);
  const before = current.filter((e) => wanted.has(e.id)).map((e) => e.id);
  const reordered = kept.some((id, i) => id !== before[i]);
  return { stops: [...next], added, moved, removed, reordered };
}

/** A route's stop list once `leaving` estates have gone, in the old order. */
export function stopsWithout(
  current: { id: number; routeStopOrder: number | null }[],
  leaving: Set<number>,
): number[] {
  return [...current]
    .sort((a, b) => (a.routeStopOrder ?? 0) - (b.routeStopOrder ?? 0))
    .filter((e) => !leaving.has(e.id))
    .map((e) => e.id);
}

export interface ArchiveFacts {
  estates: number;
  /** Fertilizer requests still to be delivered on the route (any state before delivery). */
  openFertilizer: number;
  collectingToday: boolean;
  /** Collections still waiting on the route from today on. */
  waitingCollections: number;
  pendingStopChange: boolean;
}

/** Why a route can't be archived yet, in words for the user. Empty = it can. */
export function archiveBlockers(f: ArchiveFacts): string[] {
  const out: string[] = [];
  if (f.estates > 0) {
    out.push(
      `${f.estates} estate${f.estates === 1 ? ' is' : 's are'} still on this route. Move ${f.estates === 1 ? 'it' : 'them'} to another route first.`,
    );
  }
  if (f.openFertilizer > 0) {
    out.push(
      `${f.openFertilizer} fertilizer request${f.openFertilizer === 1 ? '' : 's'} on this route ${f.openFertilizer === 1 ? 'is' : 'are'} not delivered yet.`,
    );
  }
  if (f.collectingToday) {
    out.push('Collection on this route has started today.');
  }
  if (f.waitingCollections > 0) {
    out.push(
      `${f.waitingCollections} collection${f.waitingCollections === 1 ? ' is' : 's are'} still waiting on this route.`,
    );
  }
  if (f.pendingStopChange) {
    out.push('A stop change is scheduled for this route. Cancel it first.');
  }
  return out;
}
