import type { EvidencePhoto } from '../types'

/* Weight complaints (#208) — the shapes of backend collections/complaint-map.ts. */

export type ComplaintStatus = 'open' | 'acknowledged' | 'resolved'

export interface ComplaintHistoryEntry {
  at: string
  kind: 'raised-system' | 'raised-person' | 'acknowledged' | 'resolved' | 'closed-regrade'
  by: string
  role: string
  note: string | null
}

export interface ComplaintRow {
  id: string
  status: ComplaintStatus
  raisedAt: string
  raisedBy: 'system' | 'person'
  raisedByName: string
  delivery: { id: string; date: string; estateId: number | null; estateName: string }
  estateKg: number
  factoryKg: number
  /** factory − estate, kg */
  diffKg: number
  /** |factory − estate| ÷ estate, % */
  diffPct: number | null
  description: string | null
}

export interface Complaint extends ComplaintRow {
  tolerancePct: number
  overTolerance: boolean
  photos: EvidencePhoto[]
  delivery: ComplaintRow['delivery'] & { status: string; graded: boolean }
  history: ComplaintHistoryEntry[]
  canAcknowledge: boolean
  canResolve: { allowed: boolean; reason: string | null; who: string[] }
}
