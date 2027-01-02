import type { AdvanceLimitVerdict, SelfIssueCheck } from '@/features/advances/advance-limit'
import type { SettlementCalculation } from './settlement-run-types'
export type EstateStatus = 'Active' | 'Inactive'

export interface EstateOwner {
  id: string
  estateName: string
  ownerName: string
  nic: string
  contact: string
  email?: string
  location: string
  address: string
  /** the route's name; assigned at registration, changed on the Routes page */
  route: string
  /** the route's id, for a link to it; null when the estate is on no route */
  routeId: number | null
  /** the map pin in decimal degrees; both null when there is none */
  lat: number | null
  lng: number | null
  /** exempt from transport cost deduction when true */
  selfDelivery: boolean
  status: EstateStatus
  ytdDeliveriesKg: number
  bank: { bank: string; branch: string; account: string }
  /** how the owner is paid — cash owners need no bank details */
  paymentMethod: OwnerPaymentMethod
  documents: Array<{ name: string; uploadedOn: string }>
  lastUpdatedBy?: string
  lastUpdatedOn?: string
}

export type OwnerPaymentMethod = 'bank' | 'cash'

export type EstateAdvanceStatus = 'Pending deduction' | 'Recovering' | 'Deducted'

export interface EstateAdvance {
  id: string
  estateId: string
  estateName: string
  amount: number
  reason: string
  dateIssued: string
  issuedBy: string
  status: EstateAdvanceStatus
}

/** EST-05 (Estate-Owner-Advances-Addendum §3) — balances from the server's estate-advance-balance.ts */
export type EstateAdvanceRecovery = 'Pending deduction' | 'Recovering' | 'Deducted'

export interface EstateAdvanceRow extends EstateAdvance {
  ownerName: string
  routeId: number | null
  route: string
  recovered: number
  remaining: number
  recovery: EstateAdvanceRecovery
  /** one installment a settlement period */
  plan: { installment: number; months: number; startPeriod: string }
  nextPeriod: string | null
  clearedPeriod: string | null
  carriedForward: number
  /** "Outstanding: estate inactive" — a balance left on an estate that's no longer active */
  estateInactive: boolean
}

export interface EstateAdvanceListResult extends PaginatedResult<EstateAdvanceRow> {
  summary: {
    /** issued in the range */
    issued: number
    issuedCount: number
    /** recovered by settlements processed in the range */
    deducted: number
    /** every remaining balance, any date */
    pendingDeduction: number
    pendingCount: number
  }
  routes: { id: number; name: string }[]
  issuers: string[]
}

export interface EstateAdvanceScheduleRow {
  period: string
  planned: number
  deducted: number
  carried: number
  status: 'Deducted' | 'Reserved' | 'Planned'
  settlementId: string | null
  settlementStatus: 'Pending' | 'Processed' | null
}

export interface EstateAdvanceReschedule {
  id: number
  installmentAmount: number
  startPeriod: string
  note: string
  status: 'Pending' | 'Approved' | 'Rejected'
  requestedBy: string | null
  decidedBy: string | null
  decidedOn: string | null
  decisionReason: string | null
  requestedOn: string
}

export interface EstateAdvanceDetail {
  advance: EstateAdvanceRow
  schedule: EstateAdvanceScheduleRow[]
  repayments: { kind: 'cash' | 'bank'; amount: number; paidOn: string | null; reference: string | null; recordedBy: string | null }[]
  reschedules: EstateAdvanceReschedule[]
}

/** The Issue form's helper once an estate is picked (Estate-Owner-Advances-Addendum §4–5). */
export interface EstateAdvanceContext {
  estateId: string
  estateName: string
  active: boolean
  outstandingAdvanceRs: number
  openAdvances: { id: string; remaining: number; nextPeriod: string | null }[]
  /** average net over the last 3 processed settlements — null when none are processed */
  averageNetRs: number | null
  averagePeriods: string[]
  deductionCapPct: number
  netWarnPct: number
  maxInstallmentMonths: number
}

/** `GET /estates/:id/advance-limit` (edit, like issuing): what the issue form shows under the amount. */
export interface EstateAdvanceLimit {
  /** the issuing limits for the typed amount (max, one open advance per estate, active) */
  limit: AdvanceLimitVerdict
  /** the viewer may not issue to an estate they own (same login or NIC) */
  selfIssue: SelfIssueCheck
}

/** 'Legacy' = a seeded snapshot kept read-only and never processed (Settlement-Addendum). */
export type SettlementStatus = 'Pending' | 'Processed' | 'Legacy'

/*
  Settlement per the proposal's payment formula:
  gross = Σ(grade weight × rate at collection time), less transport (waived on
  self-delivery), fertilizer dispatches (FERT-03 linked dispatches) and
  advances (EST-05). The ~Rs. 3 bank charge stays an unresolved open item —
  displayed as a note, never deducted until decided.
*/
export interface Settlement {
  id: string
  estateId: string
  estateName: string
  period: string
  superKg: number
  normalKg: number
  superRate: number
  normalRate: number
  transportCost: number
  fertilizerDeduction: number
  advanceDeduction: number
  /** signed carry-over from approved grading corrections on already-settled deliveries (0 when none) */
  adjustment: number
  status: SettlementStatus
  selfDelivery: boolean
  /** excluded from a run and flagged, same exception pattern as payroll (UC-054) */
  missingBank?: boolean
  processedBy?: string
  processedOn?: string
  /** Administration-Addendum §4 — frozen when processed, live while pending; null on older history */
  transport?: TransportLine | null
  /** the gross the generator priced (rate periods); absent on seeded rows */
  grossAmount?: number
  /** made by the settlement generator (its calculation is frozen once processed) */
  generated?: boolean
  legacyReason?: string
  /** a generated draft the run leaves out, and why */
  excludedReason?: string
  payoutMethod?: OwnerPaymentMethod
}

/** The transport line of a settlement: a fixed monthly charge per estate. */
export interface TransportLine {
  status: 'charged' | 'exempt' | 'no_deliveries' | 'not_configured'
  /** the month's charge */
  charge: number
  /** carried in from the estate's last processed settlement */
  carriedIn: number
  /** taken from this settlement */
  taken: number
  /** left owing, carried to the next settlement */
  carriedOut: number
  versionId: number | null
  /** 'YYYY-MM' the version charges from */
  versionMonth: string | null
  frozen: boolean
}

/*
  Settlement period view (Settlement-Period-View-Addendum) — mirrors the backend's
  `settlement-view.ts`. Every figure, the summary and the filtering are server-side.
*/
export interface SettlementDeductions {
  transport: number
  fertilizer: number
  advances: number
}

export interface SettlementRow extends Settlement {
  month: string // 'YYYY-MM'
  ownerName: string
  routeId: number | null
  route: string
  paymentMethod: OwnerPaymentMethod
  gross: number
  deductions: SettlementDeductions
  deductionsTotal: number
  net: number
}

/** A period's figures (Legacy rows never count). Mirrors the backend's `settlement-view.ts`. */
export interface SettlementSummary {
  month: string | null
  /** drafts + processed */
  prepared: number
  /** estates that need a settlement this month; null for all periods */
  eligible: number | null
  processed: number
  pending: number
  legacy: number
  /** gross leaf value */
  gross: number
  /** adjustments are signed (+/−) */
  deductions: SettlementDeductions & { adjustments: number }
  deductionsTotal: number
  net: number
  /** estates with payable deliveries but no draft yet; null for all periods */
  notPrepared: number | null
  /** estates "Prepare settlements" makes or recalculates a draft for; null for all periods */
  willPrepare: number | null
  latestMonth: string | null
}

export interface SettlementListResult {
  rows: SettlementRow[]
  page: number
  limit: number
  total: number
  hasMore: boolean
  summary: SettlementSummary
  months: string[]
  routes: { id: number; name: string }[]
}

/** An estate with deliveries in the month and no settlement yet — and why. */
export interface UnsettledOwner {
  estateId: string
  estateName: string
  ownerName: string
  route: string
  paymentMethod: OwnerPaymentMethod
  /** payable deliveries */
  deliveries: number
  gradedKg: number
  /** 'not_prepared' = Prepare settlements makes its draft; 'waiting' = nothing payable yet */
  state: 'not_prepared' | 'waiting'
  reason: string
}

/** The owner statement's letterhead and addressee. */
export interface StatementParties {
  factory: { name: string; address: string; contact: string; email: string; registrationNo: string }
  owner: {
    name: string
    estateName: string
    address: string
    payoutMethod: OwnerPaymentMethod
    bank: string
    /** only the last 4 digits */
    accountMasked: string
  }
}

export interface SettlementDetail {
  settlement: SettlementRow
  /** a generated settlement's calculation — frozen once processed, live for a draft; null on seeded rows */
  calculation: SettlementCalculation | null
  statement: StatementParties
  deliveries: { id: string; date: string; superKg: number; normalKg: number; paid: boolean }[]
  fertilizerCharges: { id: string; date: string; quantityKg: number; ratePerKg: number; totalCharge: number; recovered: boolean }[]
  advances: { id: string; dateIssued: string; amount: number; reason: string; status: EstateAdvanceStatus }[]
}

/*
  Estate Owner Lifetime History (EST-03 amended + EST-10) — mirrors the
  backend's `estate-lifetime-map.ts` byte-for-byte. Every figure here is
  computed server-side (addendum §3); no component sums a table for a total.
*/

export interface EstateLifetimeMetrics {
  memberSince: string // 'YYYY-MM-DD'
  tenureMonths: number
  lifetime: {
    deliveredKg: number
    earnedRs: number
    fertilizerRs: number
    fertilizerOrders: number
    gradeSuperPct: number
    gradeNormalPct: number
    advancesRs: number
  }
  outstanding: {
    fertilizerUndeductedRs: number
    /** remaining over open advances — the shared estate-advance balance */
    advancesRs: number
    openAdvanceCount: number
    undeductedDispatchCount: number
    lastSettlementRs: number | null
    lastSettlementDate: string | null
  }
  comparison: {
    deliveredVsAvgPct: number | null
    qualityVsAvgPct: number | null
  }
  disputes: {
    total: number
    resolved: number
    open: number
  }
  routeHistory: Array<{ route: string; from: string; to: string | null }>
}

export type TimelineEntryType = 'Delivery' | 'Fertilizer' | 'Settlement' | 'Advance' | 'Account' | 'Registered'

export interface TimelineEntry {
  id: string
  type: TimelineEntryType
  date: string // ISO
  description: string
  value?: number
  recordHref?: string
}

export interface TimelinePage {
  entries: TimelineEntry[]
  page: number
  limit: number
  total: number
  hasMore: boolean
}

export interface EstateAnalytics {
  estateId: string
  estateName: string
  revenueTrend: Array<{ month: string; revenue: number }>
  gradeSplit: { superPct: number }
  /** lifetime: all confirmed kg ÷ months with deliveries */
  avgMonthlyKg: number
  /** last 6 months ÷ 6 — the figure compared with the factory average */
  last6MonthlyKg: number
  /** the factory's last 6 months, per estate per month */
  factoryAvgMonthlyKg: number
  factoryAvgSuperPct: number
  deliveredVsAvgPct: number | null
}

export interface PaginatedResult<T> {
  rows: T[]
  page: number
  limit: number
  total: number
  hasMore: boolean
}

/*
  EST-01 amended — the roster-wide directory row. Mirrors the backend's
  `EstateDirectoryRow` byte-for-byte; the same §3 rules apply (Confirmed
  deliveries, processed-only earnings, outstanding = charges − recovered),
  so these figures always agree with what EST-03's Lifetime Summary shows.
*/
export interface EstateDirectoryRow {
  id: string
  estateName: string
  ownerName: string
  route: string
  status: EstateStatus
  registeredOn: string
  tenureMonths: number
  ytdDeliveriesKg: number
  lastDeliveryDate: string | null
  lastPaymentRs: number | null
  lastPaymentDate: string | null
  /** owed to the factory: unpaid fertilizer + remaining advances */
  outstandingRs: number
  fertilizerOutstandingRs: number
  advanceOutstandingRs: number
  hasOutstanding: boolean
  lifetimeEarnedRs: number
  lifetimeDeliveredKg: number
  superPct: number
  qualityTrend: Array<{ month: string; superPct: number }>
  documentCount: number
}

/*
  EST-03 amended — a Fertilizer tab row, one per dispatch charged to this
  estate. Mirrors the backend's `EstateFertilizerRecord` byte-for-byte. The
  Timeline's Fertilizer entries' `recordHref` deep-links to this tab.
*/
export interface EstateFertilizerRecord {
  id: string // 'FC-0001'
  date: string // ISO
  item: string
  quantityKg: number
  ratePerKg: number
  totalCharge: number
  /** null = outstanding, not yet recovered at a settlement. */
  settlementId: string | null
  /** formatted 'FR-2026-0001'; null for an ad-hoc dispatch. */
  requestId: string | null
  batchId: string | null // formatted 'FB-0001'
  lotNumber: string | null
}
