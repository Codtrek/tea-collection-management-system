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
  /** set when the stop comes from another route (Review then asks why, once for all moves) */
  movedFrom: { routeId: number; routeName: string } | null
}

export function toDraftStop(e: MapEstate, routeId: number): DraftStop {
  const fromOther = e.routeId !== null && e.routeId !== routeId
  return {
    estateId: e.estateId,
    estateNo: e.estateNo,
    name: e.name,
    ownerName: e.ownerName,
    lat: e.lat,
    lng: e.lng,
    saved: e.routeId === routeId,
    movedFrom: fromOther ? { routeId: e.routeId!, routeName: e.routeName ?? `Route ${e.routeId}` } : null,
  }
}

/** What the search box matches: name, owner, estate number or supplier number. */
export function matchesEstate(e: MapEstate, q: string): boolean {
  const needle = q.trim().toLowerCase()
  if (!needle) return true
  return [e.name, e.ownerName, e.estateNo, e.supplierNo].some((v) => v?.toLowerCase().includes(needle))
}
