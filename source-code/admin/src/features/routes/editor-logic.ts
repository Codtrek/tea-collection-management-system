import { diffStops, normaliseCode, type DetailsDraft } from './route-logic'
import type { DraftStop } from './draft'
import type { RouteDetail, RouteInput } from './types'

export const STEPS = [
  { id: 'details', label: 'Details' },
  { id: 'estates', label: 'Estates' },
  { id: 'agent', label: 'Agent' },
  { id: 'review', label: 'Review' },
] as const
export type StepId = (typeof STEPS)[number]['id']

/**
 * The step to show: the one in the URL, else Estates for a route with no stops yet (a route just
 * created, or one still empty), else Details.
 */
export function stepFromUrl(param: string | null, estateCount: number): StepId {
  const known = STEPS.find((s) => s.id === param)
  if (known) return known.id
  return estateCount === 0 ? 'estates' : 'details'
}

export const detailsOf = (r: Pick<RouteDetail, 'name' | 'code' | 'area' | 'weekdays'>): DetailsDraft => ({
  name: r.name,
  code: r.code,
  area: r.area ?? '',
  weekdays: [...r.weekdays].sort(),
})

/** Only the fields that changed, as PATCH /routes/:id takes them; null when nothing did. */
export function detailsPatch(route: RouteDetail, d: DetailsDraft): RouteInput | null {
  const out: RouteInput = {}
  if (d.name.trim() !== route.name) out.name = d.name.trim()
  if (normaliseCode(d.code) !== route.code) out.code = normaliseCode(d.code)
  if ((d.area.trim() || null) !== route.area) out.area = d.area.trim() || null
  if ([...d.weekdays].sort().join() !== [...route.weekdays].sort().join()) out.weekdays = [...d.weekdays].sort()
  return Object.keys(out).length > 0 ? out : null
}

export interface SavePlan {
  details: RouteInput | null
  stops: { estateIds: number[]; confirmMoves: boolean; reason?: string } | null
  agent: { agentId: number; reason?: string } | null
}

/** What Review will send, in order: details, then stops, then the agent. */
export function savePlan(
  route: RouteDetail,
  draft: DetailsDraft,
  stops: DraftStop[],
  agent: { currentId: number | null; pickedId: number | null; reason: string },
  reason: string,
): SavePlan {
  const ids = stops.map((s) => s.estateId)
  const moved = stops.some((s) => s.movedFrom)
  const stopsChanged = diffStops(
    route.stops.map((s) => s.estateId),
    ids,
  ).changed
  return {
    details: detailsPatch(route, draft),
    stops: stopsChanged ? { estateIds: ids, confirmMoves: moved, ...(moved ? { reason } : {}) } : null,
    agent:
      agent.pickedId !== null && agent.pickedId !== agent.currentId
        ? { agentId: agent.pickedId, ...(agent.reason.trim() ? { reason: agent.reason.trim() } : {}) }
        : null,
  }
}

export const nothingToSave = (p: SavePlan) => !p.details && !p.stops && !p.agent

/** Review's one question: a save that moves estates from other routes needs to say why, once. */
export function reviewIssue(plan: SavePlan, moveReason: string): string | null {
  if (plan.stops?.confirmMoves && !moveReason.trim()) return 'Say why these estates are moving.'
  return null
}
