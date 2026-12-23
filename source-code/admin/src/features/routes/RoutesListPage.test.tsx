import { describe, expect, it } from 'vitest'
import { filterRoutes, routeAgents } from './route-list'
import { RoutesListContent, type RoutesListContentProps } from './RoutesListPage'
import { htmlOf, textOf } from './test-render'
import type { RouteRow } from './types'

const agent = (agentId: number, name: string, since = '2026-01-01') => ({
  agentId,
  employeeId: `EMP-000${agentId}`,
  name,
  since,
  startsLater: false,
})

const row = (over: Partial<RouteRow>): RouteRow => ({
  id: 1,
  code: 'R1',
  name: 'Route 1',
  area: null,
  status: 'active',
  weekdays: [1, 4],
  estateCount: 6,
  agent: agent(1, 'R. Senanayake'),
  nextAgent: null,
  pendingChangeDate: null,
  archivedAt: null,
  ...over,
})

const rows: RouteRow[] = [
  row({}),
  row({ id: 7, code: 'HS-1', name: 'Hill Side', estateCount: 0, agent: null, weekdays: [] }),
  row({ id: 3, code: 'R3', name: 'Route 3', status: 'archived', agent: null, estateCount: 0 }),
  row({ id: 4, code: 'R4', name: 'Route 4', weekdays: [2], agent: agent(2, 'W. Gunaratne'), nextAgent: agent(4, 'N. Perera', '2026-12-22') }),
]

const props = (over: Partial<RoutesListContentProps> = {}): RoutesListContentProps => ({
  rows,
  isPending: false,
  isError: false,
  onRetry: () => {},
  canEdit: true,
  filters: { status: 'active', agentId: null, weekday: null },
  onFilter: () => {},
  onOpen: () => {},
  ...over,
})

describe('Routes list', () => {
  it('"New route" shows only with routes = Edit', () => {
    expect(textOf(<RoutesListContent {...props()} />)).toContain('New route')
    expect(textOf(<RoutesListContent {...props({ canEdit: false })} />)).not.toContain('New route')
  })

  it('a route with no estates shows a muted "No estates yet" badge, others their count', () => {
    const html = htmlOf(<RoutesListContent {...props()} />)
    expect(html).toContain('No estates yet')
    expect(html).toMatch(/text-text-muted[^>]*>No estates yet/)
    expect(textOf(<RoutesListContent {...props()} />)).toMatch(/Route 1 Mon, Thu R\. Senanayake 6 Active/)
  })

  it('shows tomorrow\'s agent beside today\'s', () => {
    expect(textOf(<RoutesListContent {...props()} />)).toContain('W. Gunaratne N. Perera from 22 Dec 2026')
  })

  it('loading and error states, never an empty table', () => {
    expect(textOf(<RoutesListContent {...props({ rows: undefined, isPending: true })} />)).not.toContain('No routes')
    expect(textOf(<RoutesListContent {...props({ rows: undefined, isError: true })} />)).toContain("Couldn't load the routes")
    expect(textOf(<RoutesListContent {...props({ rows: [] })} />)).toContain('No routes yet')
  })

  it('filters by status, agent (today or tomorrow) and day', () => {
    const ids = (f: Parameters<typeof filterRoutes>[1]) => filterRoutes(rows, f).map((r) => r.id)
    expect(ids({ status: 'active', agentId: null, weekday: null })).toEqual([1, 7, 4])
    expect(ids({ status: 'archived', agentId: null, weekday: null })).toEqual([3])
    expect(ids({ status: 'all', agentId: 4, weekday: null })).toEqual([4])
    expect(ids({ status: 'all', agentId: null, weekday: 4 })).toEqual([1, 3])
    expect(routeAgents(rows).map((a) => a.name)).toEqual(['N. Perera', 'R. Senanayake', 'W. Gunaratne'])
  })
})
