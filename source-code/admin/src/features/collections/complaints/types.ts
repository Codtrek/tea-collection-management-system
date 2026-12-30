import type { EvidencePhoto } from '../types'

/* Complaints (#208): weight and fertilizer — the shapes of backend collections/complaint-map.ts. */

export type ComplaintStatus = 'open' | 'acknowledged' | 'resolved'
export type ComplaintKind = 'weight' | 'fertilizer'

export interface ComplaintHistoryEntry {
  at: string
  kind: 'raised-system' | 'raised-person' | 'acknowledged' | 'resolved' | 'closed-regrade'
  by: string
  role: string
  note: string | null
}

export interface CanResolve {
  allowed: boolean
  reason: string | null
  who: string[]
}

export interface WeightComplaintRow {
  kind: 'weight'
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

export interface FertilizerComplaintRow {
  kind: 'fertilizer'
  id: string
  status: ComplaintStatus
  raisedAt: string
  raisedBy: 'person'
  raisedByName: string
  estate: { id: number; name: string }
  request: {
    /** 'FR-2026-0012' */
    id: string
    item: string
    deliveredKg: number
    /** the factory date of the last delivered part */
    deliveredOn: string | null
  }
  description: string | null
}

export type ComplaintRow = WeightComplaintRow | FertilizerComplaintRow

export interface WeightComplaint extends WeightComplaintRow {
  tolerancePct: number
  overTolerance: boolean
  photos: EvidencePhoto[]
  delivery: WeightComplaintRow['delivery'] & { status: string; graded: boolean }
  history: ComplaintHistoryEntry[]
  canAcknowledge: boolean
  canResolve: CanResolve
}

/** One delivery attempt of the request. */
export interface FertilizerComplaintPart {
  attemptNo: number
  scheduledDate: string
  outcome: 'delivered' | 'partial' | 'failed' | null
  deliveredKg: number | null
  /** when the agent's outcome reached the server */
  recordedAt: string | null
  agentName: string | null
  handoverBy: string | null
  handoverAt: string | null
  handoverKg: number | null
  ownerName: string | null
  ownerConfirmedAt: string | null
}

export interface FertilizerComplaint extends FertilizerComplaintRow {
  request: FertilizerComplaintRow['request'] & {
    status: string
    quantityKg: number
    approvedKg: number | null
    ratePerKg: number | null
    /** Σ the request's charges, Rs */
    chargedRs: number
    paymentMethod: string
  }
  /** the part the complaint is about: the last delivered one */
  part: FertilizerComplaintPart | null
  parts: FertilizerComplaintPart[]
  history: ComplaintHistoryEntry[]
  canAcknowledge: boolean
  canResolve: CanResolve
}

export type Complaint = WeightComplaint | FertilizerComplaint

/** The estate a complaint is about, whichever kind it is. */
export function complaintEstate(c: ComplaintRow): { id: number | null; name: string } {
  return c.kind === 'weight' ? { id: c.delivery.estateId, name: c.delivery.estateName } : c.estate
}
