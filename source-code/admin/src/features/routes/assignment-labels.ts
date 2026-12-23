import type { RouteAssignment } from './types'

/*
  How a row of route_assignments reads, on the route's Agent history tab and on the agent's own
  Routes tab. One place, so both pages say the same thing.
*/

export const ASSIGNMENT_STATUS_LABEL: Record<RouteAssignment['status'], string> = {
  PENDING: 'Waiting for the agent',
  ACTIVE: 'Active',
  DECLINED: 'Declined',
  EXPIRED: 'Expired',
  CANCELLED: 'Cancelled',
}

export const assignmentType = (a: Pick<RouteAssignment, 'type'>) => (a.type === 'PERMANENT' ? 'Primary' : 'Cover')

/**
 * The "To" of an assignment: its last day when it has one; "Current" while an active one is
 * open; otherwise what happened to it. (A replacement made on the day an assignment starts
 * cancels it, so it has no last day and must not read "Current".)
 */
export function assignmentEnd(a: Pick<RouteAssignment, 'status' | 'validTo'>): { date: string } | { label: string } {
  if (a.validTo) return { date: a.validTo }
  if (a.status === 'ACTIVE') return { label: 'Current' }
  return { label: ASSIGNMENT_STATUS_LABEL[a.status] }
}

/**
 * Why an ended primary ended, for the agent's history: "Replaced by K. Perera: <the new row's
 * reason>", or "Ended: <the reason given when the agent was removed>". Null when nothing says
 * (still open, a cover, or the agent stopped being an agent).
 */
export function endNote(a: Pick<RouteAssignment, 'endedBy'>): string | null {
  const e = a.endedBy
  if (!e) return null
  if (e.kind === 'replaced') return e.reason ? `Replaced by ${e.agentName}: ${e.reason}` : `Replaced by ${e.agentName}`
  return e.reason ? `Ended: ${e.reason}` : 'Ended'
}
