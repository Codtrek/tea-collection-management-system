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
