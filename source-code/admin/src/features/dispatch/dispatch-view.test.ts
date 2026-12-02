import { describe, expect, it } from 'vitest'
import {
  distanceM,
  nearestStop,
  readFilters,
  routeColourIndex,
  summaryCounts,
  visibleAgents,
  visibleRoutes,
  writeFilters,
  type DispatchFilters,
} from './dispatch-view'
import type { BoardAgent, BoardRoute, DispatchBoard } from './types'

const agent = (id: number, o: Partial<BoardAgent> = {}): BoardAgent => ({
  agentId: id,
  employeeId: `EMP-${id}`,
  name: `Agent ${id}`,
  routeId: id,
  routeName: `Route ${id}`,
  ownRoutes: [{ routeId: id, name: `Route ${id}` }],
  scheduledRoutes: [{ routeId: id, name: `Route ${id}`, covering: false }],
  coveringRouteId: null,
  coveringRouteName: null,
  status: 'Not started',
  absent: false,
  stopsDone: 0,
  stopsTotal: 0,
  kgCollected: 0,
  shiftStartedAt: null,
  lastSeen: null,
  freshness: 'none',
  ageMin: null,
  position: null,
  ...o,
})

const route = (id: number, o: Partial<BoardRoute> = {}): BoardRoute => ({
  routeId: id,
  name: `Route ${id}`,
  scheduled: true,
  nextCollectionDay: null,
  agentId: id,
  agentName: `Agent ${id}`,
  covered: false,
  stopsDone: 0,
  stopsTotal: 0,
  stops: [],
  ...o,
})

const board: DispatchBoard = {
  date: '2026-12-02',
  generatedAt: '2026-12-02T04:00:00Z',
  agents: [
    agent(1, { status: 'On route', shiftStartedAt: '2026-12-02T01:00:00Z' }),
    agent(2, { status: 'Absent', absent: true }),
    // covering route 2, shift not started yet → "Not started"
    agent(3, {
      status: 'Covering',
      scheduledRoutes: [
        { routeId: 3, name: 'Route 3', covering: false },
        { routeId: 2, name: 'Route 2', covering: true },
      ],
    }),
    agent(4, { status: 'Completed' }),
    // holds a route that doesn't run today
    agent(5, { status: 'Not scheduled', scheduledRoutes: [] }),
  ],
  routes: [route(1), route(2, { agentId: 3, covered: true }), route(3), route(4), route(5, { scheduled: false }), route(6, { agentId: null, agentName: null })],
  coverRequests: [],
  missedCheckins: [],
  mapCentre: null,
}

const none: DispatchFilters = { view: 'table', hidden: [], card: null, route: null, agent: null, status: null }

describe('summary cards (real board data only)', () => {
  it('counts each card from the board', () => {
    expect(summaryCounts(board)).toEqual({
      scheduled: 4,
      onRoute: 1,
      notStarted: 1,
      completed: 1,
      absent: 1,
      noAgent: 1,
    })
  })
  it('a card filters the table and the map the same way', () => {
    expect(visibleAgents(board, { ...none, card: 'notStarted' }).map((a) => a.agentId)).toEqual([3])
    expect(visibleRoutes(board, { ...none, card: 'notStarted' }).map((r) => r.routeId)).toEqual([2, 3])
    // "Routes with no agent" has no agents to list; the map shows those routes
    expect(visibleAgents(board, { ...none, card: 'noAgent' })).toEqual([])
    expect(visibleRoutes(board, { ...none, card: 'noAgent' }).map((r) => r.routeId)).toEqual([6])
  })
  it('route / agent / status filters; a route filter finds its cover too', () => {
    expect(visibleAgents(board, { ...none, route: 2 }).map((a) => a.agentId)).toEqual([2, 3])
    expect(visibleAgents(board, { ...none, agent: 4 }).map((a) => a.agentId)).toEqual([4])
    expect(visibleAgents(board, { ...none, status: 'Absent' }).map((a) => a.agentId)).toEqual([2])
    // routes that don't run that day never show on the map
    expect(visibleRoutes(board, none).map((r) => r.routeId)).not.toContain(5)
  })
})

describe('URL state', () => {
  it('reads and writes view + filters, keeping other parameters (the date) and dropping defaults', () => {
    const p = writeFilters(new URLSearchParams('date=2026-12-01'), { view: 'map', card: 'onRoute', route: 3 })
    expect(p.toString()).toBe('date=2026-12-01&view=map&card=onRoute&route=3')
    expect(readFilters(p)).toEqual({ view: 'map', hidden: [], card: 'onRoute', route: 3, agent: null, status: null })
    // switching view keeps the filters
    expect(readFilters(writeFilters(p, { view: 'table' }))).toMatchObject({ view: 'table', card: 'onRoute', route: 3 })
  })
  it('map layers: only the switched-off ones are written, in a fixed order', () => {
    const p = writeFilters(new URLSearchParams(), { hidden: ['positions', 'paths'] })
    expect(p.toString()).toBe('hide=paths%2Cpositions')
    expect(readFilters(p).hidden).toEqual(['paths', 'positions'])
    expect(writeFilters(p, { hidden: [] }).toString()).toBe('')
  })
  it('ignores junk', () => {
    expect(readFilters(new URLSearchParams('view=globe&card=bogus&route=x&status=Lost&hide=roads'))).toEqual(none)
  })
})

describe('positions and colours', () => {
  it('route colours are stable per route and cycle through 8', () => {
    expect(routeColourIndex(board, 1)).toBe(1)
    expect(routeColourIndex(board, 6)).toBe(6)
  })
  it('"last seen near" is the nearest mapped stop, rounded, information only', () => {
    expect(nearestStop(null, [])).toBeNull()
    const near = nearestStop({ lat: 6.9, lng: 80.79 }, [
      { name: 'Far', lat: 7.2, lng: 81.0 },
      { name: 'No map', lat: null, lng: null },
      { name: 'Near', lat: 6.901, lng: 80.79 },
    ])
    expect(near?.name).toBe('Near')
    expect(near?.distanceM).toBe(110)
    expect(Math.round(distanceM({ lat: 0, lng: 0 }, { lat: 0, lng: 1 }) / 1000)).toBe(111)
  })
})
