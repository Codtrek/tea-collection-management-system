import {
  archiveBlockers,
  effectiveDate,
  planStops,
  stopsWithout,
  type StopEstate,
} from './route-rules';
import { nextRouteCode } from './route-code';

const e = (
  id: number,
  routeId: number | null,
  order: number | null,
): StopEstate => ({
  id,
  name: `Estate ${id}`,
  routeId,
  routeName: routeId ? `Route ${routeId}` : null,
  routeStopOrder: order,
});

describe('route rules', () => {
  it('a change applies today, or tomorrow once collecting has started', () => {
    expect(effectiveDate('2026-10-09', false)).toBe('2026-10-09');
    expect(effectiveDate('2026-10-09', true)).toBe('2026-10-10');
    expect(effectiveDate('2026-12-31', true)).toBe('2027-01-01');
  });

  it('sorts a new stop list into added, moved, removed and reordered', () => {
    const estates = [
      e(1, 1, 1),
      e(2, 1, 2),
      e(3, 1, 3),
      e(4, 2, 1),
      e(5, null, null),
    ];
    const plan = planStops(1, [3, 1, 4, 5], estates);
    expect(plan.added.map((x) => x.id)).toEqual([5]);
    expect(plan.moved.map((x) => x.id)).toEqual([4]);
    expect(plan.removed.map((x) => x.id)).toEqual([2]);
    expect(plan.reordered).toBe(true);
    expect(plan.stops).toEqual([3, 1, 4, 5]);
  });

  it('the same order with an estate added at the end is not a reorder', () => {
    const plan = planStops(
      1,
      [1, 2, 5],
      [e(1, 1, 1), e(2, 1, 2), e(5, null, null)],
    );
    expect(plan.reordered).toBe(false);
    expect(plan.added.map((x) => x.id)).toEqual([5]);
  });

  it('refuses an estate twice or one it does not know', () => {
    expect(() => planStops(1, [1, 1], [e(1, 1, 1)])).toThrow(
      'An estate appears twice in the stop list.',
    );
    expect(() => planStops(1, [7], [])).toThrow('Estate 7 is not known.');
  });

  it('a route left by some estates keeps the others in their order', () => {
    expect(
      stopsWithout([e(1, 2, 3), e(2, 2, 1), e(3, 2, 2)], new Set([3])),
    ).toEqual([2, 1]);
  });

  it('names every reason a route cannot be archived', () => {
    expect(
      archiveBlockers({
        estates: 0,
        openFertilizer: 0,
        collectingToday: false,
        waitingCollections: 0,
        pendingStopChange: false,
      }),
    ).toEqual([]);
    expect(
      archiveBlockers({
        estates: 2,
        openFertilizer: 1,
        collectingToday: true,
        waitingCollections: 3,
        pendingStopChange: true,
      }),
    ).toEqual([
      '2 estates are still on this route. Move them to another route first.',
      '1 fertilizer request on this route is not delivered yet.',
      'Collection on this route has started today.',
      '3 collections are still waiting on this route.',
      'A stop change is scheduled for this route. Cancel it first.',
    ]);
  });
});

describe('nextRouteCode', () => {
  it('is one more than the highest R<n>, not a gap', () => {
    expect(nextRouteCode(['R1', 'R2', 'R5'])).toBe('R6');
  });
  it('starts at R1 and ignores codes in any other form', () => {
    expect(nextRouteCode([])).toBe('R1');
    expect(nextRouteCode(['HS-1', 'R4-2', 'R', 'r9', 'KANDY'])).toBe('R1');
  });
  it('counts archived routes too: they are in the list it is given', () => {
    // R7 is archived but still the factory's; a new route never reuses its code
    expect(nextRouteCode(['R1', 'R7'])).toBe('R8');
  });
});
