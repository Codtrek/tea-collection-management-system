import { describe, expect, it } from 'vitest'
import { htmlOf, textOf } from '@/features/routes/test-render'
import { assignmentEnd, endNote } from '@/features/routes/assignment-labels'
import type { AgentRoutes, RouteAssignment } from '@/features/routes/types'
import { resolveEmployeeTab } from './links'
import { ROUTES_TAB, showAgentRoutes, sinceLabel } from './agent-routes'
import { AgentRoutesCardView } from './AgentRoutesCard'
import { AgentRoutesView } from './AgentRoutesTab'

const TODAY = '2026-12-22'

const route = (id: number, code: string, name: string, weekdays: number[], estateCount: number, since: string) => ({
  id,
  code,
  name,
  area: null,
  status: 'active' as const,
  weekdays,
  estateCount,
  agent: null,
  nextAgent: null,
  pendingChangeDate: null,
  archivedAt: null,
  since,
})

const row = (over: Partial<RouteAssignment>): RouteAssignment => ({
  id: 1,
  routeId: 3,
  routeCode: 'R3',
  routeName: 'Route 3',
  type: 'PERMANENT',
  status: 'ACTIVE',
  agentId: 2,
  agentName: 'K. Weerasinghe',
  employeeId: 'EMP-0008',
  validFrom: '2026-03-01',
  validTo: null,
  createdBy: 'A. Bandara',
  reason: null,
  ...over,
})

const data = (over: Partial<AgentRoutes> = {}): AgentRoutes => ({
  agentId: 2,
  current: [route(3, 'R3', 'Route 3', [2, 6], 4, '2026-03-01'), route(8, 'R8', 'Hill Side', [1], 1, '2026-12-23')],
  coveringToday: null,
  history: [row({})],
  total: 1,
  ...over,
})

const card = (d: AgentRoutes, canAssign = false) =>
  textOf(<AgentRoutesCardView state={{ kind: 'ready', data: d }} canAssign={canAssign} today={TODAY} />)

describe('agent profile: "Current routes" card', () => {
  it('lists each route with code, name, days, estates, a since date and a link to the route', () => {
    const text = card(data())
    expect(text).toContain('Current routes')
    expect(text).toContain('R3 · Route 3')
    expect(text).toContain('Tue, Sat · 4 estates')
    expect(text).toContain('Since 01 Mar 2026')
    expect(text).toContain('Mon · 1 estate')
    // a route he takes over tomorrow reads "From", not "Since"
    expect(text).toContain('From 23 Dec 2026')
    const html = htmlOf(<AgentRoutesCardView state={{ kind: 'ready', data: data() }} canAssign={false} today={TODAY} />)
    expect(html).toContain('href="/routes/3"')
    expect(html).toContain('href="/routes/8"')
  })

  it('marks the route he is covering today', () => {
    const text = card(data({ coveringToday: { routeId: 5, routeName: 'Route 5', routeCode: 'R5' } }))
    expect(text).toContain('Cover today R5 · Route 5')
    expect(text).not.toContain('No route assigned')
  })

  it('says "No route assigned" when he has none, and shows Cover today even then', () => {
    expect(card(data({ current: [], history: [], total: 0 }))).toContain('No route assigned')
    const coverOnly = card(data({ current: [], coveringToday: { routeId: 5, routeName: 'Route 5', routeCode: 'R5' } }))
    expect(coverOnly).toContain('Cover today')
    expect(coverOnly).not.toContain('No route assigned')
  })

  it('"Assign route" links to the Routes list, only for route editors', () => {
    expect(card(data(), false)).not.toContain('Assign route')
    const html = htmlOf(<AgentRoutesCardView state={{ kind: 'ready', data: data() }} canAssign today={TODAY} />)
    expect(html).toMatch(/href="\/routes"[^>]*>Assign route</)
  })

  it('has loading and error states', () => {
    expect(htmlOf(<AgentRoutesCardView state={{ kind: 'loading' }} canAssign={false} today={TODAY} />)).toContain('Loading routes')
    expect(textOf(<AgentRoutesCardView state={{ kind: 'error' }} canAssign={false} today={TODAY} />)).toContain(
      "Couldn't load this agent's routes",
    )
  })
})

describe('agent profile: Routes tab', () => {
  it('shows the current routes, then the history with type, dates, who and why', () => {
    const history = [
      row({ id: 3, type: 'COVER', routeCode: 'R5', routeName: 'Route 5', validFrom: '2026-12-22', validTo: '2026-12-22', reason: 'Leave' }),
      row({ id: 2, validFrom: '2026-03-01', validTo: null }),
      row({ id: 1, routeCode: 'R1', routeName: 'Route 1', validFrom: '2026-01-05', validTo: '2026-02-28', reason: 'Rotation' }),
    ]
    const text = textOf(<AgentRoutesView data={data({ history, total: 3 })} page={1} today={TODAY} onPage={() => {}} />)
    expect(text.indexOf('Current routes')).toBeLessThan(text.indexOf('Route history'))
    for (const h of ['Route', 'Type', 'From', 'To', 'Assigned by', 'Reason']) expect(text).toContain(h)
    expect(text).toContain('R5 · Route 5 Cover 22 Dec 2026 22 Dec 2026 A. Bandara Leave')
    expect(text).toContain('R3 · Route 3 Primary 01 Mar 2026 Current A. Bandara None given')
    expect(text).toContain('R1 · Route 1 Primary 05 Jan 2026 28 Feb 2026 A. Bandara Rotation')
  })

  it('pages when there are more rows than fit', () => {
    const html = htmlOf(<AgentRoutesView data={data({ total: 60 })} page={1} today={TODAY} onPage={() => {}} />)
    expect(html).toContain('Page 1 of 3')
    expect(htmlOf(<AgentRoutesView data={data()} page={1} today={TODAY} onPage={() => {}} />)).not.toContain('Page 1 of')
  })

  it('an assignment cancelled before it began has no end date and is not "Current"', () => {
    expect(assignmentEnd({ status: 'ACTIVE', validTo: null })).toEqual({ label: 'Current' })
    expect(assignmentEnd({ status: 'ACTIVE', validTo: '2026-12-21' })).toEqual({ date: '2026-12-21' })
    expect(assignmentEnd({ status: 'CANCELLED', validTo: null })).toEqual({ label: 'Cancelled' })
  })

  it('an ended row says how it ended: replaced (the new row\'s reason) or removed (the reason given)', () => {
    expect(endNote({ endedBy: { kind: 'replaced', agentName: 'K. Perera', reason: 'Moved to the factory floor' } })).toBe(
      'Replaced by K. Perera: Moved to the factory floor',
    )
    expect(endNote({ endedBy: { kind: 'replaced', agentName: 'K. Perera', reason: null } })).toBe('Replaced by K. Perera')
    expect(endNote({ endedBy: { kind: 'removed', reason: 'Route archived' } })).toBe('Ended: Route archived')
    expect(endNote({ endedBy: { kind: 'removed', reason: null } })).toBe('Ended')
    expect(endNote({ endedBy: null })).toBeNull()
    expect(endNote({})).toBeNull()
  })

  it('shows the end note under the end date of the ended row only', () => {
    const history = [
      row({ id: 2, validFrom: '2026-12-22', validTo: null }),
      row({
        id: 1,
        routeCode: 'R1',
        routeName: 'Route 1',
        validFrom: '2026-01-05',
        validTo: '2026-12-21',
        endedBy: { kind: 'replaced', agentName: 'K. Perera', reason: 'Moved to the factory floor' },
      }),
    ]
    const text = textOf(<AgentRoutesView data={data({ history, total: 2 })} page={1} today={TODAY} onPage={() => {}} />)
    expect(text).toContain('21 Dec 2026 Replaced by K. Perera: Moved to the factory floor')
    expect(text.match(/Replaced by/g)).toHaveLength(1)
  })

  it('says "From" only for a start after today', () => {
    expect(sinceLabel('2026-12-22', TODAY)).toBe('Since')
    expect(sinceLabel('2026-12-23', TODAY)).toBe('From')
  })
})

describe('who sees the routes card and tab', () => {
  const grant =
    (levels: Partial<Record<'employees' | 'routes', 'view' | 'edit'>>) =>
    (module: 'employees' | 'routes', level: 'view' | 'edit') =>
      levels[module] === 'edit' || (levels[module] === 'view' && level === 'view')

  it('a Tea Collecting Agent, for a viewer with employees and routes access', () => {
    expect(showAgentRoutes(true, grant({ employees: 'view', routes: 'view' }))).toBe(true)
  })

  it('never for another role', () => {
    expect(showAgentRoutes(false, grant({ employees: 'edit', routes: 'edit' }))).toBe(false)
  })

  it('never for a viewer without routes: view (or without employees: view)', () => {
    expect(showAgentRoutes(true, grant({ employees: 'edit' }))).toBe(false)
    expect(showAgentRoutes(true, grant({ routes: 'edit' }))).toBe(false)
  })

  it('a ?tab=routes link falls back to Overview when the tab is hidden', () => {
    expect(resolveEmployeeTab(ROUTES_TAB, ['overview', 'employment', ROUTES_TAB])).toBe('routes')
    expect(resolveEmployeeTab(ROUTES_TAB, ['overview', 'employment'])).toBe('overview')
  })
})
