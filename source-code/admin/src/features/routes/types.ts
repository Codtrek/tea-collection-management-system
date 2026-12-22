/*
  Collection routes (Routes-Addendum) — mirrors the backend's `route-management` shapes.
  Weekdays are 0 = Sunday … 6 = Saturday, as the server stores them.
*/

export type RouteStatus = 'active' | 'archived'

export interface RouteAgent {
  agentId: number
  /** 'EMP-0012' — the agent's employee profile */
  employeeId: string
  name: string
  /** first day of this primary assignment */
  since: string
  /** the assignment starts on a later day (changed after collection started today) */
  startsLater: boolean
}

export interface RouteRow {
  id: number
  code: string
  name: string
  area: string | null
  status: RouteStatus
  weekdays: number[]
  estateCount: number
  agent: RouteAgent | null
  /** the primary from tomorrow, when it differs from today's */
  nextAgent: RouteAgent | null
  pendingChangeDate: string | null
  archivedAt: string | null
}

export interface RouteStop {
  estateId: number
  estateNo: string
  name: string
  ownerName: string | null
  location: string
  lat: number | null
  lng: number | null
  stopOrder: number
  selfDelivery: boolean
}

export interface RouteAssignment {
  id: number
  routeId: number
  routeCode: string
  routeName: string
  type: 'PERMANENT' | 'COVER'
  status: 'PENDING' | 'ACTIVE' | 'DECLINED' | 'EXPIRED' | 'CANCELLED'
  agentId: number
  agentName: string
  employeeId: string | null
  validFrom: string
  validTo: string | null
  createdBy: string
  reason: string | null
  /** How an ended primary ended — sent on the agent's history only. */
  endedBy?: AssignmentEnd | null
}

/** Replaced: the reason is the new row's. Removed: the reason given when the agent was taken off. */
export type AssignmentEnd =
  | { kind: 'replaced'; agentName: string; reason: string | null }
  | { kind: 'removed'; reason: string | null }

/** GET /employees/:id/route-assignments: an agent's routes now, any cover today, and the history. */
export interface AgentRoutes {
  agentId: number
  /** the routes he is the primary agent of; `since` is the start of the current assignment */
  current: (RouteRow & { since: string })[]
  coveringToday: { routeId: number; routeName: string; routeCode: string } | null
  /** newest first, one page */
  history: RouteAssignment[]
  total: number
}

export interface PendingStopChange {
  routeId: number
  effectiveDate: string
  estateIds: number[]
  reason: string | null
  createdBy: string
  createdAt: string
  otherRouteIds: number[]
}

export interface RouteDetail extends RouteRow {
  createdAt: string
  stops: RouteStop[]
  coverToday: { agentId: number; name: string; status: string } | null
  history: RouteAssignment[]
  pendingChange: PendingStopChange | null
  collectingToday: boolean
}

export interface MapEstate {
  estateId: number
  estateNo: string
  name: string
  ownerName: string | null
  location: string
  supplierNo: string | null
  lat: number | null
  lng: number | null
  routeId: number | null
  routeCode: string | null
  routeName: string | null
  stopOrder: number | null
}

export interface RouteMap {
  factory: { lat: number; lng: number } | null
  routeId: number
  /** the factory's estates with a map pin */
  estates: MapEstate[]
  /** the ones with no pin */
  noLocation: MapEstate[]
}

export interface StopChangeResult {
  routeId: number
  /** false: collection has started today on a route it touches, so it waits for `effectiveDate` */
  applied: boolean
  effectiveDate: string
  added: number
  moved: { estateId: number; name: string; fromRouteId: number; fromRouteName: string }[]
  removed: number
  reordered: boolean
}

/** GET /routes/:id/move-preview — what follows an estate to this route. */
export interface MovePreview {
  routeId: number
  effectiveDate: string
  ownerNextCollectionDay: string | null
  estates: {
    estateId: number
    estateNo: string
    name: string
    fromRoute: { id: number; code: string; name: string }
    records: { recordId: string; date: string; status: string }[]
    fertilizerRequests: { requestId: string; item: string; qtyKg: number; status: string }[]
    deliveries: {
      deliveryId: number
      requestId: string
      item: string
      qtyKg: number
      scheduledDate: string
      newDate: string
    }[]
    /** the move would be refused with this text (fertilizer is with an agent) */
    blocked: string | null
  }[]
}

/** GET /routes/agents — the editor's agent picker. */
export interface EditorAgent {
  agentId: number
  employeeId: string
  name: string
  routes: { id: number; code: string; name: string; weekdays: number[]; startsLater: boolean }[]
}

export interface RouteAuditEntry {
  id: string
  timestamp: string
  user: string
  role: string
  action: string
  module: string
  record?: string
  recordHref?: string
  details?: string
  before?: Record<string, unknown>
  after?: Record<string, unknown>
  reason?: string
}

export interface RouteInput {
  name?: string
  code?: string
  area?: string | null
  weekdays?: number[]
}
