import {
  buildDayStops,
  collectedAtOf,
  orderDayStops,
  stopCountsOf,
  type EstateGeo,
} from './day-stops';

const estates = new Map<number, EstateGeo>([
  [1, { id: 1, name: 'Ambewela', lat: 6.9, lng: 80.79 }],
  [2, { id: 2, name: 'Bogawantalawa', lat: 6.95, lng: 80.7 }],
  [3, { id: 3, name: 'Craighead', lat: 6.91, lng: 80.8 }],
  [4, { id: 4, name: 'Delta', lat: 7.2, lng: 81.0 }],
  [5, { id: 5, name: 'No Coordinates', lat: null, lng: null }],
]);

const rec = (
  id: string,
  estateId: number,
  status: string,
  collected: string | null = null,
  kg = 100,
) => ({
  id,
  estateId,
  estateName: estates.get(estateId)?.name ?? '?',
  status,
  weightKg: kg,
  timeline: collected
    ? [
        { status: 'Agent Assigned', timestamp: '2026-12-02T06:00:00' },
        { status: 'Collected', timestamp: collected },
      ]
    : [{ status: 'Agent Assigned', timestamp: '2026-12-02T06:00:00' }],
});

describe('day stops: one per estate, tea + fertilizer merged', () => {
  it('stops come from the day’s records and deliveries; a fertilizer-only visit is a stop of its own', () => {
    const stops = buildDayStops({
      records: [rec('R1', 1, 'agent_assigned')],
      deliveries: [
        {
          id: 9,
          estateId: 1,
          item: 'Urea',
          qtyKg: 50,
          outcome: null,
          recordedAt: null,
        },
        {
          id: 10,
          estateId: 2,
          item: 'T65',
          qtyKg: 25,
          outcome: null,
          recordedAt: null,
        },
      ],
      estates,
    });
    expect(
      stops.map((s) => [s.name, s.tea.length, s.fertilizer.length]),
    ).toEqual(
      expect.arrayContaining([
        ['Ambewela', 1, 1],
        ['Bogawantalawa', 0, 1],
      ]),
    );
    expect(stopCountsOf(stops)).toEqual({ done: 0, total: 2 });
  });

  it('a stop is done only when its tea is collected AND its delivery recorded', () => {
    const [stop] = buildDayStops({
      records: [rec('R1', 1, 'collected', '2026-12-02T08:10:00', 120)],
      deliveries: [
        {
          id: 9,
          estateId: 1,
          item: 'Urea',
          qtyKg: 50,
          outcome: null,
          recordedAt: null,
        },
      ],
      estates,
    });
    expect(stop.status).toBe('pending');
    expect(stop.visitedAt).toBeNull();
    expect(stop.kg).toBe(120);
    const [after] = buildDayStops({
      records: [rec('R1', 1, 'collected', '2026-12-02T08:10:00', 120)],
      deliveries: [
        {
          id: 9,
          estateId: 1,
          item: 'Urea',
          qtyKg: 50,
          outcome: 'delivered',
          recordedAt: '2026-12-02T08:20:00',
        },
      ],
      estates,
    });
    expect(after.status).toBe('done');
    expect(after.visitedAt).toBe('2026-12-02T08:20:00');
  });

  it('the visit time is the timeline’s "Collected" entry — never invented', () => {
    expect(collectedAtOf([{ status: 'Collected', timestamp: 'T1' }])).toBe(
      'T1',
    );
    expect(collectedAtOf([{ status: 'Approved', timestamp: 'T0' }])).toBeNull();
    expect(collectedAtOf(null)).toBeNull();
    const [s] = buildDayStops({
      records: [rec('R1', 1, 'collected', null)],
      deliveries: [],
      estates,
    });
    expect(s.status).toBe('done');
    expect(s.visitedAt).toBeNull();
  });
});

describe('ordering', () => {
  it('done stops by visit time, then pending by nearest-neighbour from the last done one; "next" is the first pending', () => {
    const stops = buildDayStops({
      records: [
        rec('R3', 3, 'collected', '2026-12-02T09:00:00'),
        rec('R1', 1, 'collected', '2026-12-02T08:00:00'),
        rec('R4', 4, 'agent_assigned'),
        rec('R2', 2, 'agent_assigned'),
      ],
      deliveries: [],
      estates,
    });
    expect(stops.map((s) => [s.order, s.name, s.status, s.next])).toEqual([
      [1, 'Ambewela', 'done', false],
      [2, 'Craighead', 'done', false],
      // Craighead (6.91, 80.80) is nearer Bogawantalawa than Delta
      [3, 'Bogawantalawa', 'pending', true],
      [4, 'Delta', 'pending', false],
    ]);
  });

  it('with nothing done, the suggested order starts from the westernmost stop', () => {
    const order = orderDayStops([
      {
        name: 'East',
        status: 'pending' as const,
        visitedAt: null,
        lat: 6.9,
        lng: 81.0,
      },
      {
        name: 'West',
        status: 'pending' as const,
        visitedAt: null,
        lat: 6.9,
        lng: 80.5,
      },
      {
        name: 'Mid',
        status: 'pending' as const,
        visitedAt: null,
        lat: 6.9,
        lng: 80.7,
      },
    ]);
    expect(order.map((s) => s.name)).toEqual(['West', 'Mid', 'East']);
  });

  it('pending stops follow the route’s saved order; done stops stay first and the rest are suggested after', () => {
    const onRoute = new Map<number, EstateGeo>([
      [1, { ...estates.get(1)!, routeId: 7, stopOrder: 3 }],
      [2, { ...estates.get(2)!, routeId: 7, stopOrder: 2 }],
      [3, { ...estates.get(3)!, routeId: 7, stopOrder: 1 }],
      // a saved order on ANOTHER route doesn't count on route 7
      [4, { ...estates.get(4)!, routeId: 8, stopOrder: 1 }],
      [5, { ...estates.get(5)!, routeId: 7, stopOrder: 4 }],
    ]);
    const stops = buildDayStops({
      routeId: 7,
      records: [
        rec('R4', 4, 'agent_assigned'),
        rec('R1', 1, 'agent_assigned'),
        rec('R5', 5, 'agent_assigned'),
        rec('R2', 2, 'collected', '2026-12-02T08:00:00'),
        rec('R3', 3, 'agent_assigned'),
      ],
      deliveries: [],
      estates: onRoute,
    });
    expect(stops.map((s) => [s.name, s.stopOrder, s.next])).toEqual([
      ['Bogawantalawa', 2, false],
      ['Craighead', 1, true],
      ['Ambewela', 3, false],
      // stop order 4 has no coordinates but still keeps its place on the route
      ['No Coordinates', 4, false],
      ['Delta', null, false],
    ]);
  });

  it('without a route, no stop has a saved order (the old suggested order)', () => {
    const stops = buildDayStops({
      records: [rec('R1', 1, 'agent_assigned')],
      deliveries: [],
      estates: new Map([[1, { ...estates.get(1)!, routeId: 7, stopOrder: 1 }]]),
    });
    expect(stops[0].stopOrder).toBeNull();
  });

  it('a stop without coordinates is listed last, never placed on the map', () => {
    const stops = buildDayStops({
      records: [rec('R5', 5, 'agent_assigned'), rec('R1', 1, 'agent_assigned')],
      deliveries: [],
      estates,
    });
    expect(stops.at(-1)).toMatchObject({
      name: 'No Coordinates',
      lat: null,
      lng: null,
    });
  });
});
