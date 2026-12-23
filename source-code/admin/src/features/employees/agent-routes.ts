/*
  The agent profile's routes (Routes-Addendum §8): the Overview card and the Routes tab exist only
  for a Tea Collecting Agent, and only for viewers who may see both employees and routes (the
  server asks for the same two permissions).
*/

/** The tab id, right after Employment. */
export const ROUTES_TAB = 'routes'

export function showAgentRoutes(
  isAgent: boolean,
  can: (module: 'employees' | 'routes', level: 'view' | 'edit') => boolean,
): boolean {
  return isAgent && can('employees', 'view') && can('routes', 'view')
}

/** "Since 3 Mar 2026", or "From 23 Dec 2026" for a route he takes over later. */
export function sinceLabel(since: string, today: string): 'Since' | 'From' {
  return since > today ? 'From' : 'Since'
}

/** The one query the card and the Routes tab's first page share. */
export const agentRoutesKey = (employeeId: string, page: number) => ['employee', employeeId, 'route-assignments', page] as const
