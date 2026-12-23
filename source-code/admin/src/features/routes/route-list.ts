import type { RouteRow } from './types'

/* The Routes list's filters (kept in the URL by the page). */

export interface RouteListFilters {
  status: 'active' | 'archived' | 'all'
  agentId: number | null
  /** 0 = Sunday … 6 = Saturday */
  weekday: number | null
}

/** An agent filter matches today's primary and the one taking over from tomorrow. */
export function filterRoutes(rows: RouteRow[], f: RouteListFilters): RouteRow[] {
  return rows
    .filter((r) => f.status === 'all' || r.status === f.status)
    .filter((r) => f.agentId === null || r.agent?.agentId === f.agentId || r.nextAgent?.agentId === f.agentId)
    .filter((r) => f.weekday === null || r.weekdays.includes(f.weekday))
}

/** The agents the list's routes name, once each, by name. */
export function routeAgents(rows: RouteRow[]): { agentId: number; name: string }[] {
  const seen = new Map<number, string>()
  for (const r of rows) {
    for (const a of [r.agent, r.nextAgent]) if (a && !seen.has(a.agentId)) seen.set(a.agentId, a.name)
  }
  return [...seen].map(([agentId, name]) => ({ agentId, name })).sort((a, b) => a.name.localeCompare(b.name))
}
