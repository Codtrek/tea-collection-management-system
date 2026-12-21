import { apiFetch } from '@/lib/api'
import type {
  AgentRoutes,
  EditorAgent,
  MovePreview,
  PendingStopChange,
  RouteAuditEntry,
  RouteDetail,
  RouteInput,
  RouteMap,
  RouteRow,
  RouteStatus,
  StopChangeResult,
} from '@/features/routes/types'

/* Collection routes (Routes-Addendum). Reads need routes = View; writes need routes = Edit. */

export interface RouteFilters {
  status?: RouteStatus
  agentId?: number
  weekday?: number
}

export function listRoutes(f: RouteFilters = {}): Promise<RouteRow[]> {
  const qs = new URLSearchParams()
  if (f.status) qs.set('status', f.status)
  if (f.agentId !== undefined) qs.set('agentId', String(f.agentId))
  if (f.weekday !== undefined) qs.set('weekday', String(f.weekday))
  const s = qs.toString()
  return apiFetch<RouteRow[]>(`/routes${s ? `?${s}` : ''}`)
}

export const getRoute = (id: number) => apiFetch<RouteDetail>(`/routes/${id}`)
export const getRouteMap = (id: number) => apiFetch<RouteMap>(`/routes/${id}/map`)
export const getRouteChanges = (id: number) => apiFetch<RouteAuditEntry[]>(`/routes/${id}/changes`)
export const getPendingChange = (id: number) => apiFetch<PendingStopChange | null>(`/routes/${id}/pending-change`)
export const getEditorAgents = () => apiFetch<EditorAgent[]>('/routes/agents')

/** An agent's routes for his employee profile (needs employees = View and routes = View). */
export function getAgentRoutes(employeeId: string, page = 1, pageSize = 25): Promise<AgentRoutes> {
  return apiFetch<AgentRoutes>(`/employees/${encodeURIComponent(employeeId)}/route-assignments?page=${page}&pageSize=${pageSize}`)
}

/** The factory's next free "R<n>", which the New route form prefills (routes: edit). */
export const getNextRouteCode = () => apiFetch<{ code: string }>('/routes/next-code')

export function getMovePreview(routeId: number, estateIds: number[]): Promise<MovePreview> {
  return apiFetch<MovePreview>(`/routes/${routeId}/move-preview?estateIds=${estateIds.join(',')}`)
}

export function createRoute(input: RouteInput): Promise<RouteDetail> {
  return apiFetch<RouteDetail>('/routes', { method: 'POST', body: JSON.stringify(input) })
}

export function updateRoute(id: number, input: RouteInput): Promise<RouteDetail> {
  return apiFetch<RouteDetail>(`/routes/${id}`, { method: 'PATCH', body: JSON.stringify(input) })
}

/** The route's whole stop list in visiting order (add, move and reorder in one call). */
export function setRouteStops(
  id: number,
  input: { estateIds: number[]; confirmMoves?: boolean; reason?: string },
): Promise<StopChangeResult> {
  return apiFetch<StopChangeResult>(`/routes/${id}/stops`, { method: 'PUT', body: JSON.stringify(input) })
}

export function cancelPendingChange(id: number): Promise<{ ok: true }> {
  return apiFetch(`/routes/${id}/pending-change`, { method: 'DELETE' })
}

export function assignRouteAgent(id: number, input: { agentId: number; reason?: string }): Promise<RouteDetail> {
  return apiFetch<RouteDetail>(`/routes/${id}/agent`, { method: 'PUT', body: JSON.stringify(input) })
}

export function archiveRoute(id: number, reason: string): Promise<RouteDetail> {
  return apiFetch<RouteDetail>(`/routes/${id}/archive`, { method: 'POST', body: JSON.stringify({ reason }) })
}

export function restoreRoute(id: number): Promise<RouteDetail> {
  return apiFetch<RouteDetail>(`/routes/${id}/restore`, { method: 'POST' })
}
