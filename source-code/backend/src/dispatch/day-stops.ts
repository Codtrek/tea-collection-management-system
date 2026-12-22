/**
 * A route's stops on one date (Dispatch-Map addendum) — kept free of Nest/TypeORM so the rules
 * are unit-tested on their own.
 *
 * A stop is an estate the agent must visit that day: a tea pickup (a collection record dated
 * that day on the route) and/or a fertilizer delivery scheduled for that day on the route —
 * merged into one stop per estate, the same way the agent app merges them (AgentSelfService
 * .myStops). Nothing is invented: a stop with no coordinates is listed, never placed on the map;
 * a visit time is only ever one the system recorded.
 */

/** Tea is collected once the agent has weighed it (estate weight). */
export const TEA_DONE = new Set(['collected', 'confirmed']);

export interface TeaPart {
  recordId: string;
  status: string;
  /** estate weight; only meaningful once collected */
  weightKg: number;
  /** the timeline's "Collected" time (local, as recorded), when collected */
  collectedAt: string | null;
}

export interface FertilizerPart {
  deliveryId: number;
  item: string;
  qtyKg: number;
  /** delivered / partial / failed once the agent recorded it; null while due */
  outcome: string | null;
  /** device time of the outcome */
  recordedAt: string | null;
}

export interface DayStop {
  /** 1-based position in the order below */
  order: number;
  /** null for an old record with no estate link — still a stop, by name, never mapped */
  estateId: number | null;
  name: string;
  /** null when the estate has no coordinates — listed, never mapped */
  lat: number | null;
  lng: number | null;
  status: 'done' | 'pending';
  /** the first pending stop in order */
  next: boolean;
  /** done stops: when (the latest recorded time of its tasks) */
  visitedAt: string | null;
  /** kg collected here (estate weight), 0 when no tea yet */
  kg: number;
  /** the estate's place on this route (Routes-Addendum), null when it has none here */
  stopOrder: number | null;
  tea: TeaPart[];
  fertilizer: FertilizerPart[];
}

export interface EstateGeo {
  id: number;
  name: string;
  lat: number | null;
  lng: number | null;
  /** the estate's route and its place on it */
  routeId?: number | null;
  stopOrder?: number | null;
}

export interface RouteDayInput {
  /** the route these stops are on: an estate's saved stop order counts only on its own route */
  routeId?: number;
  records: Array<{
    id: string;
    estateId: number | null;
    estateName: string;
    status: string;
    weightKg: number;
    timeline: Array<{ status: string; timestamp: string }> | null;
  }>;
  deliveries: Array<{
    id: number;
    estateId: number;
    item: string;
    qtyKg: number;
    outcome: string | null;
    recordedAt: string | null;
  }>;
  estates: Map<number, EstateGeo>;
}

/** When the record's timeline says it was collected (the latest "Collected" entry), else null. */
export function collectedAtOf(
  timeline: Array<{ status: string; timestamp: string }> | null,
): string | null {
  const hits = (timeline ?? []).filter((t) => t.status === 'Collected');
  return hits.length > 0 ? hits[hits.length - 1].timestamp : null;
}

/**
 * Ordering:
 *  1. done stops by the time they were visited;
 *  2. pending stops with a saved place on the route, in the route's order (Routes-Addendum);
 *  3. other pending stops by greedy nearest-neighbour from the last stop so far (or, with none,
 *     from the westernmost pending stop) — a SUGGESTED order, and labelled so;
 *  4. stops with no coordinates last, by name.
 */
export function orderDayStops<
  T extends {
    status: 'done' | 'pending';
    visitedAt: string | null;
    lat: number | null;
    lng: number | null;
    name: string;
    stopOrder?: number | null;
  },
>(stops: T[]): T[] {
  const located = (s: T) => s.lat !== null && s.lng !== null;
  const saved = (s: T) => s.stopOrder !== null && s.stopOrder !== undefined;
  const done = stops
    .filter((s) => s.status === 'done')
    .sort((a, b) =>
      (a.visitedAt ?? '9999').localeCompare(b.visitedAt ?? '9999'),
    );
  const routeOrder = stops
    .filter((s) => s.status === 'pending' && saved(s))
    .sort((a, b) => (a.stopOrder as number) - (b.stopOrder as number));
  const pendingGeo = stops.filter(
    (s) => s.status === 'pending' && !saved(s) && located(s),
  );
  const unplaced = stops
    .filter((s) => s.status === 'pending' && !saved(s) && !located(s))
    .sort((a, b) => a.name.localeCompare(b.name));
  const lastDone = [...done, ...routeOrder].reverse().find(located);
  const ordered: T[] = [];
  const remaining = [...pendingGeo];
  let from: { lat: number; lng: number } | null = lastDone
    ? { lat: lastDone.lat as number, lng: lastDone.lng as number }
    : null;
  if (!from && remaining.length > 0) {
    remaining.sort((a, b) => (a.lng as number) - (b.lng as number));
    const first = remaining.shift() as T;
    ordered.push(first);
    from = { lat: first.lat as number, lng: first.lng as number };
  }
  while (remaining.length > 0) {
    let best = 0;
    let bestD = Infinity;
    remaining.forEach((s, i) => {
      const d =
        ((s.lat as number) - from!.lat) ** 2 +
        ((s.lng as number) - from!.lng) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    const pick = remaining.splice(best, 1)[0];
    ordered.push(pick);
    from = { lat: pick.lat as number, lng: pick.lng as number };
  }
  return [...done, ...routeOrder, ...ordered, ...unplaced];
}

/** Builds one route's stops for the date: one per estate, tea + fertilizer merged, ordered. */
export function buildDayStops(input: RouteDayInput): DayStop[] {
  const byEstate = new Map<
    string,
    {
      estateId: number | null;
      name: string;
      tea: TeaPart[];
      fertilizer: FertilizerPart[];
    }
  >();
  const slot = (estateId: number | null, name: string) => {
    const key = estateId !== null ? `id:${estateId}` : `name:${name}`;
    let s = byEstate.get(key);
    if (!s) {
      s = { estateId, name, tea: [], fertilizer: [] };
      byEstate.set(key, s);
    }
    return s;
  };
  for (const r of input.records) {
    slot(r.estateId, r.estateName).tea.push({
      recordId: r.id,
      status: r.status,
      weightKg: r.weightKg,
      collectedAt: TEA_DONE.has(r.status) ? collectedAtOf(r.timeline) : null,
    });
  }
  for (const d of input.deliveries) {
    slot(
      d.estateId,
      input.estates.get(d.estateId)?.name ?? `Estate ${d.estateId}`,
    ).fertilizer.push({
      deliveryId: d.id,
      item: d.item,
      qtyKg: d.qtyKg,
      outcome: d.outcome,
      recordedAt: d.recordedAt,
    });
  }
  const stops = [...byEstate.values()].map((s) => {
    const estateId = s.estateId;
    const geo = estateId !== null ? input.estates.get(estateId) : undefined;
    const teaDone = s.tea.every((t) => TEA_DONE.has(t.status));
    const fertDone = s.fertilizer.every((f) => f.outcome !== null);
    const done = teaDone && fertDone;
    const times = [
      ...s.tea.map((t) => t.collectedAt),
      ...s.fertilizer.map((f) => f.recordedAt),
    ].filter((t): t is string => t !== null);
    return {
      order: 0,
      estateId,
      name: geo?.name ?? s.name,
      lat: geo?.lat ?? null,
      lng: geo?.lng ?? null,
      status: done ? ('done' as const) : ('pending' as const),
      next: false,
      visitedAt: done && times.length > 0 ? times.sort().at(-1)! : null,
      kg:
        Math.round(
          s.tea
            .filter((t) => TEA_DONE.has(t.status))
            .reduce((sum, t) => sum + t.weightKg, 0) * 10,
        ) / 10,
      stopOrder:
        geo && input.routeId !== undefined && geo.routeId === input.routeId
          ? (geo.stopOrder ?? null)
          : null,
      tea: s.tea,
      fertilizer: s.fertilizer,
    };
  });
  const ordered = orderDayStops(stops);
  const firstPending = ordered.findIndex((s) => s.status === 'pending');
  return ordered.map((s, i) => ({
    ...s,
    order: i + 1,
    next: i === firstPending,
  }));
}

export function stopCountsOf(stops: DayStop[]): {
  done: number;
  total: number;
} {
  return {
    done: stops.filter((s) => s.status === 'done').length,
    total: stops.length,
  };
}
