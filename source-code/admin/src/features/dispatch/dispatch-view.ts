import type { BoardAgent, BoardRoute, BoardStatus, DispatchBoard } from './types'

/*
  The dispatch page's view state and derived figures (Dispatch-Map addendum) — pure, so the
  cards, filters and URL rules are unit-tested without rendering. Everything here reads the
  board the server sent; nothing estimates or invents a figure or a position.
*/

export type DispatchView = 'table' | 'map'

/** The summary cards; each one is also a filter. */
export type CardKey = 'scheduled' | 'onRoute' | 'notStarted' | 'completed' | 'absent' | 'noAgent'

export const CARD_LABELS: Record<CardKey, string> = {
  scheduled: 'Agents scheduled',
  onRoute: 'On route',
  notStarted: 'Not started',
  completed: 'Completed',
  absent: 'Absent / covered',
  noAgent: 'Routes with no agent',
}

export const CARD_ORDER: CardKey[] = ['scheduled', 'onRoute', 'notStarted', 'completed', 'absent', 'noAgent']

export type MapLayer = 'stops' | 'paths' | 'positions'
export const MAP_LAYERS: MapLayer[] = ['stops', 'paths', 'positions']
export const LAYER_LABELS: Record<MapLayer, string> = {
  stops: 'Stops',
  paths: 'Approximate paths',
  positions: 'Agent positions',
}

export interface DispatchFilters {
  view: DispatchView
  /** map layers switched off (all on by default) */
  hidden: MapLayer[]
  card: CardKey | null
  route: number | null
  agent: number | null
  status: BoardStatus | null
}

const STATUSES: BoardStatus[] = ['Not started', 'On route', 'Completed', 'Absent', 'Covering', 'Not scheduled']

const num = (v: string | null) => (v && /^\d+$/.test(v) ? Number(v) : null)

/** Reads the view and filters from the URL; anything unknown falls back to the default. */
export function readFilters(params: URLSearchParams): DispatchFilters {
  const card = params.get('card')
  const status = params.get('status')
  const hidden = (params.get('hide') ?? '').split(',').filter((l): l is MapLayer => (MAP_LAYERS as string[]).includes(l))
  return {
    view: params.get('view') === 'map' ? 'map' : 'table',
    hidden: MAP_LAYERS.filter((l) => hidden.includes(l)),
    card: card && card in CARD_LABELS ? (card as CardKey) : null,
    route: num(params.get('route')),
    agent: num(params.get('agent')),
    status: status && (STATUSES as string[]).includes(status) ? (status as BoardStatus) : null,
  }
}

/** Writes them back, keeping every other parameter (e.g. the date) and dropping defaults. */
export function writeFilters(params: URLSearchParams, f: Partial<DispatchFilters>): URLSearchParams {
  const next = new URLSearchParams(params)
  const set = (k: string, v: string | number | null | undefined) => {
    if (v === null || v === undefined || v === '') next.delete(k)
    else next.set(k, String(v))
  }
  if ('view' in f) set('view', f.view === 'map' ? 'map' : null)
  if ('hidden' in f) set('hide', MAP_LAYERS.filter((l) => f.hidden?.includes(l)).join(','))
  if ('card' in f) set('card', f.card)
  if ('route' in f) set('route', f.route)
  if ('agent' in f) set('agent', f.agent)
  if ('status' in f) set('status', f.status)
  return next
}

/** Runs at least one route on the board's date (own or covered). */
const runsToday = (a: BoardAgent) => a.scheduledRoutes.length > 0
/** Covering counts as on route once the shift has started, as not started before that. */
const onRoute = (a: BoardAgent) => a.status === 'On route' || (a.status === 'Covering' && a.shiftStartedAt !== null)
const notStarted = (a: BoardAgent) => a.status === 'Not started' || (a.status === 'Covering' && a.shiftStartedAt === null)

const AGENT_CARD: Record<Exclude<CardKey, 'noAgent'>, (a: BoardAgent) => boolean> = {
  scheduled: runsToday,
  onRoute,
  notStarted: (a) => runsToday(a) && notStarted(a),
  completed: (a) => a.status === 'Completed',
  absent: (a) => a.status === 'Absent',
}

/** A route that runs that day with nobody responsible (no own agent, no cover). */
const noAgent = (r: BoardRoute) => r.scheduled && r.agentId === null

export function summaryCounts(board: DispatchBoard): Record<CardKey, number> {
  return {
    scheduled: board.agents.filter(AGENT_CARD.scheduled).length,
    onRoute: board.agents.filter(AGENT_CARD.onRoute).length,
    notStarted: board.agents.filter(AGENT_CARD.notStarted).length,
    completed: board.agents.filter(AGENT_CARD.completed).length,
    absent: board.agents.filter(AGENT_CARD.absent).length,
    noAgent: board.routes.filter(noAgent).length,
  }
}

/** The agents the table and map show under the current filters. */
export function visibleAgents(board: DispatchBoard, f: DispatchFilters): BoardAgent[] {
  return board.agents.filter((a) => {
    if (f.card === 'noAgent') return false
    if (f.card && !AGENT_CARD[f.card](a)) return false
    if (f.agent !== null && a.agentId !== f.agent) return false
    if (f.status && a.status !== f.status) return false
    if (f.route !== null && !a.scheduledRoutes.some((r) => r.routeId === f.route)) return false
    return true
  })
}

/** The routes the map shows: those that run that day, narrowed to the visible agents' routes. */
export function visibleRoutes(board: DispatchBoard, f: DispatchFilters): BoardRoute[] {
  const running = board.routes.filter((r) => r.scheduled)
  if (f.card === 'noAgent') return running.filter(noAgent)
  if (f.route !== null) return running.filter((r) => r.routeId === f.route)
  const agentFiltered = f.card !== null || f.agent !== null || f.status !== null
  if (!agentFiltered) return running
  const ids = new Set(visibleAgents(board, f).map((a) => a.agentId))
  return running.filter((r) => r.agentId !== null && ids.has(r.agentId))
}

export const hasFilters = (f: DispatchFilters) => f.card !== null || f.route !== null || f.agent !== null || f.status !== null

/** Route colours: a colour-blind-safe set (tokens --color-route-1..8), always shown with a label. */
export const ROUTE_COLOURS = 8
export function routeColourIndex(board: DispatchBoard, routeId: number): number {
  const ids = [...board.routes].map((r) => r.routeId).sort((a, b) => a - b)
  return (ids.indexOf(routeId) % ROUTE_COLOURS) + 1
}

/** Great-circle distance in metres. */
export function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6_371_000
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

/**
 * "Last seen near: <estate>, ~<distance> m" — the nearest of the agent's stops to his last fix.
 * Information only: it never says he is there, or that he is off route.
 */
export function nearestStop(
  position: { lat: number; lng: number } | null,
  stops: Array<{ name: string; lat: number | null; lng: number | null }>,
): { name: string; distanceM: number } | null {
  if (!position) return null
  let best: { name: string; distanceM: number } | null = null
  for (const s of stops) {
    if (s.lat === null || s.lng === null) continue
    const d = distanceM(position, { lat: s.lat, lng: s.lng })
    if (!best || d < best.distanceM) best = { name: s.name, distanceM: d }
  }
  return best && { name: best.name, distanceM: Math.round(best.distanceM / 10) * 10 }
}

/** The stops an agent runs on the board's date (own route and/or cover), in order per route. */
export function stopsForAgent(board: DispatchBoard, agent: BoardAgent): Array<{ route: BoardRoute; stops: BoardRoute['stops'] }> {
  const ids = new Set(agent.scheduledRoutes.map((r) => r.routeId))
  return board.routes.filter((r) => ids.has(r.routeId)).map((route) => ({ route, stops: route.stops }))
}
