import type { MapEstate } from './types'

/** One stop in the editor's draft list. */
export interface DraftStop {
  estateId: number
  estateNo: string
  name: string
  ownerName: string | null
  lat: number | null
  lng: number | null
  /** on this route when the editor opened */
  saved: boolean
  /** set when the stop comes from another route (needs a reason) */
  movedFrom: { routeId: number; routeName: string; reason: string } | null
}

export function toDraftStop(e: MapEstate, routeId: number, reason?: string): DraftStop {
  const fromOther = e.routeId !== null && e.routeId !== routeId
  return {
    estateId: e.estateId,
    estateNo: e.estateNo,
    name: e.name,
    ownerName: e.ownerName,
    lat: e.lat,
    lng: e.lng,
    saved: e.routeId === routeId,
    movedFrom: fromOther ? { routeId: e.routeId!, routeName: e.routeName ?? `Route ${e.routeId}`, reason: reason ?? '' } : null,
  }
}

/** The reasons of the staged moves, as the one reason the stops call takes. */
export function moveReason(stops: DraftStop[]): string {
  return [...new Set(stops.map((s) => s.movedFrom?.reason.trim() ?? '').filter(Boolean))].join('; ')
}

/** What the search box matches: name, owner, estate number or supplier number. */
export function matchesEstate(e: MapEstate, q: string): boolean {
  const needle = q.trim().toLowerCase()
  if (!needle) return true
  return [e.name, e.ownerName, e.estateNo, e.supplierNo].some((v) => v?.toLowerCase().includes(needle))
}
