/** Derived from expiry date — see batchStatus() in data.ts. */
export type BatchStatus = 'Fresh' | 'Expiring soon' | 'Expired' | 'Discarded'

/** Fertilizer proper vs beneficiary items (rice/food) — same request→dispatch→deduct flow (addendum §11.25). */
export type ItemCategory = 'Fertilizer' | 'Beneficiary'

export interface FertilizerBatch {
  id: string
  /** kept generic ("Item"), not hardcoded to fertilizer — beneficiary items fold in via category */
  item: string
  category: ItemCategory
  quantityKg: number
  unit: 'kg' | 'bags'
  receivedDate: string
  expiryDate: string
  location: string
  supplier: string
  lotNumber: string
  qualityNotes?: string
  discarded?: boolean
  lastUpdatedBy?: string
  lastUpdatedOn?: string
  /** server-computed on the factory calendar with the expiring-soon window — never recomputed here */
  status: BatchStatus
  /** days until expiry (negative once past) */
  daysToExpiry: number
  /** kg not promised to any request */
  freeKg: number
}

export type MovementType = 'Incoming' | 'Outgoing' | 'Write-off'

/** Why stock left the books without going to anyone (Expiry Alerts / FERT-03 "Write off"). */
export type WriteOffReason = 'expired' | 'damaged' | 'other'

export interface StockMovement {
  id: string
  batchId: string
  type: MovementType
  quantityKg: number
  date: string
  /** Outgoing: Tea Estate Owner or Collection Agent receiving the stock */
  destination?: string
  /** set on the ledger rows a request's handover / check-in wrote (read-only — FERT-02 is ad-hoc only) */
  linkedRequest?: string
  /** Incoming */
  supplier?: string
  /** Incoming: Rs per unit paid (absent on stock received before costs were recorded) */
  unitCost?: number
  /** Write-off only */
  writeOffReason?: WriteOffReason
  notes?: string
  recordedBy: string
}

/** Expiry Alerts sections — never overlapping (server-computed on the factory calendar). */
export type ExpiryBucket = 'expired' | 'soon' | 'later'

export interface ExpiryAlertBatch extends FertilizerBatch {
  bucket: ExpiryBucket
  /** active allocations still sitting on this batch */
  allocatedTo: { requestId: string; kg: number }[]
  /** open requests (oldest first) that fit whole in what's left of the batch; null once expired */
  cover: { count: number; coveredKg: number; requestedKg: number } | null
}

export interface ExpiryAlerts {
  today: string
  /** the "use first" bucket's upper bound (days) */
  soonDays: number
  /** the expiring-soon window — the last bucket's upper bound */
  windowDays: number
  summary: Record<ExpiryBucket, { count: number; kg: number }>
  batches: ExpiryAlertBatch[]
}

/*
  Request lifecycle — Fertilizer-Delivery-Addendum §3 (mirrors the backend's fertilizer-map.ts):
  Requested → Approved | Partially approved | Rejected  (or → Awaiting manager approval → …)
  → Ready for dispatch → Picked up → Out for delivery → Delivered | Partially delivered | Failed
  → Returned to factory → Rescheduled … → Needs review → Rescheduled (retry) | Cancelled
*/
export type RequestStatus =
  | 'Requested'
  | 'Awaiting manager approval'
  | 'Approved'
  | 'Partially approved'
  | 'Rejected'
  | 'Ready for dispatch'
  | 'Picked up'
  | 'Out for delivery'
  | 'Partially delivered'
  | 'Delivered'
  | 'Failed'
  | 'Returned to factory'
  | 'Rescheduled'
  | 'Needs review'
  | 'Cancelled'

/** How the request reached the portal — mobile (owner app, future) or web (phoned-in, logged via FERT-07). */
export type RequestOrigin = 'mobile' | 'web'

export type PaymentMethod = 'deduct' | 'cash' | 'bank'

export type PaymentStatus = 'Not due' | 'Pending deduction' | 'Deducted' | 'Unpaid' | 'Part paid' | 'Paid'

export type NoticeStatus = 'Queued' | 'Sent' | 'Stored, not delivered' | 'Failed' | 'Cancelled'

export type FailReason = 'owner_not_available' | 'road_not_passable' | 'owner_refused' | 'wrong_estate' | 'other'

export interface PaymentSummary {
  method: PaymentMethod
  /** Σ charges = delivered qty × the approval-time rate */
  amountOwedRs: number
  /** recovered by a processed settlement (deduct method) */
  recoveredRs: number
  /** cash / bank payments recorded by an officer */
  paidRs: number
  outstandingRs: number
  status: PaymentStatus
}

export interface DeliveryPhoto {
  label: 'Delivery photo' | 'Failed delivery photo'
  takenAt: string
  takenBy: string
  photoUrl?: string
}

/** One delivery attempt — the fertilizer flag on the estate's route stop. */
export interface DeliveryAttempt {
  id: number
  attemptNo: number
  scheduledDate: string
  routeId: number
  routeName: string
  /** before pickup: who runs the route that day (cover-aware); after: the pickup agent */
  agentId: number | null
  agentName: string | null
  covering: boolean
  /** handed over — the task now stays with this agent */
  pinned: boolean
  handoverQtyKg: number | null
  handoverBy: string | null
  handoverAt: string | null
  agentConfirmQtyKg: number | null
  agentConfirmedAt: string | null
  pickupMismatch: boolean
  outForDeliveryAt: string | null
  outcome: 'delivered' | 'partial' | 'failed' | null
  deliveredQtyKg: number | null
  shortfallReason: string | null
  ownerName: string | null
  ownerConfirmedAt: string | null
  photos: DeliveryPhoto[]
  failReason: FailReason | null
  failReasonLabel: string | null
  failNote: string | null
  recordedAt: string | null
  checkedInQtyKg: number | null
  checkedInBy: string | null
  checkedInAt: string | null
  cancelled: boolean
}

export interface FertilizerRequest {
  id: string
  orderRef: string | null
  estateId: string
  estateName: string
  routeId: number | null
  routeName: string | null
  item: string
  /** #192: the item's kind, from the factory's item list (older servers send none = fertilizer) */
  kind?: SupplyItemKind
  /**
   * #192: nothing is charged — approved as "No charge", or a beneficiary item not yet approved that
   * has no price today (server-decided)
   */
  noCharge?: boolean
  /** #192 PR 2: false once the item was deactivated — a waiting request can then only be rejected */
  itemActive?: boolean
  quantityKg: number
  requestedDate: string
  origin: RequestOrigin
  status: RequestStatus
  reason?: string
  /** Set once approved (may be < requested for a partial approval). */
  approvedQtyKg?: number
  deliveredQtyKg: number
  /** reason for a partial approval or rejection — shown to the owner */
  decisionReason?: string
  decidedBy?: string
  decidedOn?: string
  needsManager: boolean
  managerDecidedBy?: string
  managerDecidedOn?: string
  /** Rs./kg snapshotted at approval — never recalculated */
  ratePerKg: number | null
  /** stock currently promised to this request (server-computed) */
  committedKg: number
  /** the part of `committedKg` on a batch that has since expired or been discarded — move it to live stock */
  staleCommittedKg: number
  payment: PaymentSummary
  /** why the payment method can't change any more (from pickup on, or once charged); null = it may */
  paymentMethodLock?: string | null
  attempt: DeliveryAttempt | null
  /** "Attempt 2 of 3" while a delivery is in play */
  attemptLabel: string | null
  pickupMismatch: boolean
  noticeStatus: NoticeStatus | null
  /** only while Requested: can stock meet it now — same figures as FERT-01 */
  availability: RequestAvailability | null
}

export interface RequestEvent {
  at: string
  deviceAt: string | null
  actor: string
  actorRole: string
  action: string
  fromStatus: string | null
  toStatus: string | null
  note: string | null
}

export interface FertilizerRequestDetail extends FertilizerRequest {
  allocations: Array<{ batchId: string; lotNumber: string; expiryDate: string; qtyKg: number; state: 'active' | 'picked' | 'released' }>
  attempts: DeliveryAttempt[]
  timeline: RequestEvent[]
  charges: Array<{
    id: string
    deliveryId: number | null
    qtyKg: number
    ratePerKg: number
    totalRs: number
    method: PaymentMethod
    settlementId: string | null
    calculatedAt: string
  }>
  payments: Array<{ id: number; amountRs: number; paidOn: string; method: 'cash' | 'bank'; reference: string | null; recordedBy: string }>
  notices: Array<{ kind: string; status: NoticeStatus; createdAt: string; sentAt: string | null }>
  maxAttempts: number
  managerApprovalAboveKg: number
  /** complaints on this request (#208), newest first */
  complaints?: Array<{ id: string; status: 'open' | 'acknowledged' | 'resolved' }>
}

/** Item Prices (Administration-Addendum §5) — one version of an item's selling price. */
export interface FertilizerPrice {
  id: number
  item: string
  /** the per-kg price a request snapshots when approved */
  ratePerKg: number
  unit: 'kg' | 'bag'
  bagSizeKg: number | null
  pricePerUnit: number
  effectiveDate: string
  setBy: string
  reason: string | null
  status: 'current' | 'scheduled' | 'past' | 'cancelled'
  current: boolean
  cancelled: { at: string; by: string | null; reason: string | null } | null
}

/** What recent costed stock-ins cost per kg (information only). */
export interface PurchaseCost {
  item: string
  avgCostPerKg: number | null
  stockIns: number
  since: string
}

/** Coverage health of an item's available stock against its pending demand. */
/** FERT-01 status, worst first — computed by the backend's stock-position service only. */
export type CoverageStatus = 'Out of stock' | 'Short' | 'Fully committed' | 'Expiring soon' | 'Healthy'

export type RequestVerdict = 'covered' | 'covered-expiring' | 'partial' | 'none' | 'none-expired'

export interface RequestAvailability {
  verdict: RequestVerdict
  available: number
  /** FEFO over free stock for min(requested, available) — what approval would take */
  fefo: Array<{ batchId: string; lotNumber: string; expiryDate: string; daysToExpiry: number; take: number }>
  expiringBatch: { expiryDate: string; daysToExpiry: number } | null
}

/**
 * Per-item stock position (addendum §5.2). Computed only in position.ts — never
 * recalculated in a component. `available` = onHand − committed − expired and may
 * be negative (over-committed), which is the whole point of the page.
 */
export interface ItemPosition {
  item: string
  category: ItemCategory
  /** live (unexpired, not discarded) stock only */
  onHand: number
  /** expired, not yet written off — never part of On Hand */
  expiredKg: number
  committed: number
  committedValueRs: number
  available: number
  pendingDemand: number
  pendingCount: number
  expiringSoonKg: number
  nearestExpiry: string | null
  /** available ÷ pendingDemand, as a fraction; null when there is no pending demand. */
  coverageRatio: number | null
  status: CoverageStatus
  /** "Short X kg" — how much more is needed */
  shortKg: number
  expiringSoonDays: number
}

/** #192 — Fertilizer → Items: one row of the factory's list of fertilizer and beneficiary items. */
export type SupplyItemKind = 'Fertilizer' | 'Beneficiary'

/** Beneficiary item categories: a fixed list (the server checks the same one). */
export const BENEFICIARY_CATEGORIES = ['Food', 'Rice', 'Other'] as const

export interface SupplyItem {
  id: number
  name: string
  kind: SupplyItemKind
  /** beneficiary items only */
  category: string | null
  description: string | null
  unit: 'kg' | 'bags'
  active: boolean
  createdBy: string
  createdAt: string | null
  updatedAt: string | null
}

/** GET /fertilizer/items/:id/open-requests — shown before an item is deactivated (#192 PR 2). */
export interface ItemOpenRequests {
  item: string
  /** still waiting for a decision: can't be approved while the item is inactive, only rejected */
  waiting: number
  /** approved and still going out, at the approved price */
  inProgress: number
}
