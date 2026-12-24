import { apiFetch } from '@/lib/api'
import type { CollectionRecord } from '@/features/collections/types'
import type { RunTotals, SettlementRun } from '@/features/estates/settlement-run-types'
import type {
  EstateAdvance,
  EstateAdvanceContext,
  EstateAdvanceLimit,
  EstateAdvanceReschedule,
  EstateAdvanceDetail,
  EstateAdvanceListResult,
  EstateAdvanceRecovery,
  EstateAnalytics,
  EstateDirectoryRow,
  EstateFertilizerRecord,
  EstateLifetimeMetrics,
  EstateOwner,
  OwnerPaymentMethod,
  PaginatedResult,
  Settlement,
  SettlementDetail,
  SettlementListResult,
  TimelinePage,
  UnsettledOwner,
} from '@/features/estates/types'

export interface EstateInput {
  ownerName: string
  nic: string
  contact: string
  email?: string
  estateName: string
  address: string
  location: string
  /** the map pin: both numbers, or both null for none */
  lat: number | null
  lng: number | null
  selfDelivery: boolean
  paymentMethod: OwnerPaymentMethod
  bank: string
  branch: string
  account: string
}

export interface IssueAdvanceInput {
  estateId: string
  amount: number
  reason: string
  /** per settlement period; omitted = one deduction */
  installmentAmount?: number
  /** 'YYYY-MM' — the first settlement period */
  startMonth?: string
}

export function list(): Promise<EstateOwner[]> {
  return apiFetch<EstateOwner[]>('/estates')
}

/**
 * EST-01 amended — the roster-wide directory (money + tenure per owner, one
 * grouped backend pass). Distinct call from `list()` above: that one stays a
 * lightweight id+name fetch reused by several other screens' dropdowns.
 */
export function getDirectory(): Promise<EstateDirectoryRow[]> {
  return apiFetch<EstateDirectoryRow[]>('/estates/directory')
}

export function getById(id: string): Promise<EstateOwner> {
  return apiFetch<EstateOwner>(`/estates/${id}`)
}

/** Where the estate form's map opens when the estate has no pin: the factory's location, if set. */
export function getMapCentre(): Promise<{ factory: { lat: number; lng: number } | null }> {
  return apiFetch<{ factory: { lat: number; lng: number } | null }>('/estates/map-centre')
}

/** The form's values as the API takes them: the pin as lat/lng, an empty email left out. */
export function toEstateInput(form: Omit<EstateInput, 'lat' | 'lng' | 'email'> & { email?: string; pin: { lat: number; lng: number } | null }): EstateInput {
  const { pin, email, ...rest } = form
  return { ...rest, email: email || undefined, lat: pin?.lat ?? null, lng: pin?.lng ?? null }
}

export function create(input: EstateInput): Promise<EstateOwner> {
  return apiFetch<EstateOwner>('/estates', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export function update(id: string, input: EstateInput): Promise<EstateOwner> {
  return apiFetch<EstateOwner>(`/estates/${id}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  })
}

export function deactivate(id: string): Promise<EstateOwner> {
  return apiFetch<EstateOwner>(`/estates/${id}/deactivate`, { method: 'PATCH' })
}

export interface EstateAdvanceQuery {
  search?: string
  routeId?: number
  status?: EstateAdvanceRecovery
  issuedBy?: string
  /** date issued, inclusive — advances still pending deduction show whatever the dates */
  from?: string
  to?: string
  page?: number
  limit?: number
}

export function listAdvances(q: EstateAdvanceQuery): Promise<EstateAdvanceListResult> {
  return apiFetch<EstateAdvanceListResult>(`/estates/advances${toQueryString(q)}`)
}

export function getAdvance(id: string): Promise<EstateAdvanceDetail> {
  return apiFetch<EstateAdvanceDetail>(`/estates/advances/${encodeURIComponent(id)}`)
}

/** Issue form helper: open advance balance, 3-period average net, plan limits. */
export function getAdvanceContext(estateId: string): Promise<EstateAdvanceContext> {
  return apiFetch<EstateAdvanceContext>(`/estates/${encodeURIComponent(estateId)}/advance-context`)
}

/** The issuing limits for `amount` and the self-issue check (needs edit, like issuing). */
export function getAdvanceLimit(estateId: string, amount?: number): Promise<EstateAdvanceLimit> {
  const q = amount && amount > 0 ? `?amount=${amount}` : ''
  return apiFetch<EstateAdvanceLimit>(`/estates/${encodeURIComponent(estateId)}/advance-limit${q}`)
}

export function requestAdvanceReschedule(
  id: string,
  input: { installmentAmount: number; startMonth: string; note: string },
): Promise<EstateAdvanceReschedule> {
  return apiFetch<EstateAdvanceReschedule>(`/estates/advances/${encodeURIComponent(id)}/reschedules`, {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export function decideAdvanceReschedule(
  id: string,
  rid: number,
  input: { decision: 'approve' | 'reject'; reason?: string },
): Promise<EstateAdvanceReschedule> {
  return apiFetch<EstateAdvanceReschedule>(`/estates/advances/${encodeURIComponent(id)}/reschedules/${rid}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  })
}

/** An early repayment, in cash or by bank transfer. */
export function recordAdvanceRepayment(
  id: string,
  input: { kind: 'cash' | 'bank'; amount: number; paidOn: string; reference: string },
): Promise<{ remaining: number }> {
  return apiFetch<{ remaining: number }>(`/estates/advances/${encodeURIComponent(id)}/repayments`, {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export function issueAdvance(input: IssueAdvanceInput): Promise<EstateAdvance> {
  return apiFetch<EstateAdvance>('/estates/advances', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export interface SettlementQuery {
  month: string // 'YYYY-MM' | 'all'
  search?: string
  routeId?: number
  status?: string
  method?: string
  nonPositive?: boolean
  noBank?: boolean
  sort?: string
  dir?: 'asc' | 'desc'
  page?: number
  /** 0 = every filtered row (CSV export) */
  limit?: number
}

/** EST-07 period view — filtered, sorted and paged server-side; `summary` is the whole period. */
export function listSettlements(q: SettlementQuery): Promise<SettlementListResult> {
  return apiFetch<SettlementListResult>(`/estates/settlements${toQueryString(q)}`)
}

export function getSettlement(id: string): Promise<SettlementDetail> {
  return apiFetch<SettlementDetail>(`/estates/settlements/${encodeURIComponent(id)}`)
}

export function listUnsettledOwners(month: string): Promise<UnsettledOwner[]> {
  return apiFetch<UnsettledOwner[]>(`/estates/settlements/unsettled?month=${month}`)
}

/**
 * Whether transport can be charged for a settlement period (Administration-Addendum §4). Until the
 * factory's method is configured, processing estates that pay transport is refused.
 */
export function getTransportStatus(period: string): Promise<{ configured: boolean; reason: string | null }> {
  return apiFetch(`/estates/settlements/transport-status?period=${encodeURIComponent(period)}`)
}

/** Settlement generator (Settlement-Addendum): the month's run — every estate's calculation. */
export function getSettlementRun(month: string): Promise<SettlementRun> {
  return apiFetch<SettlementRun>(`/estates/settlements/run?month=${month}`)
}

/** "Prepare settlements for <month>": creates or recalculates the drafts. */
export function prepareSettlements(month: string): Promise<SettlementRun> {
  return apiFetch<SettlementRun>('/estates/settlements/prepare', {
    method: 'POST',
    body: JSON.stringify({ month }),
  })
}

/** A Manager leaves an ungraded delivery out of the month, with a reason; it rolls to the next one. */
export function excludeDelivery(deliveryId: string, month: string, reason: string): Promise<SettlementRun> {
  return apiFetch<SettlementRun>(`/estates/settlements/deliveries/${encodeURIComponent(deliveryId)}/exclude`, {
    method: 'POST',
    body: JSON.stringify({ month, reason }),
  })
}

/**
 * EST-08 — processes the month's ready drafts. `expectedNet` is the total the officer reviewed and
 * re-typed; if the figures moved since, the backend refuses and nothing is processed.
 */
export function processSettlements(
  month: string,
  expectedNet: number,
): Promise<{ processed: string[]; totals: RunTotals }> {
  return apiFetch('/estates/settlements/process', {
    method: 'POST',
    body: JSON.stringify({ month, expectedNet }),
  })
}

/* ── Estate Owner Lifetime History (EST-03 amended + EST-10) ───────── */

export interface DateRangeQuery {
  from?: string
  to?: string
  page?: number
  limit?: number
}

function toQueryString(q: object): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(q as Record<string, string | number | boolean | undefined>)) {
    if (value !== undefined && value !== '' && value !== false) params.set(key, String(value))
  }
  const s = params.toString()
  return s ? `?${s}` : ''
}

/** §3 — the shared selector every Lifetime Summary figure comes from. */
export function getLifetimeMetrics(id: string): Promise<EstateLifetimeMetrics> {
  return apiFetch<EstateLifetimeMetrics>(`/estates/${id}/lifetime`)
}

export interface TimelineQuery {
  type?: string
  from?: string
  to?: string
  page?: number
  limit?: number
}

/** §5 — the merged Delivery/Fertilizer/Settlement/Advance/Account feed. */
export function getTimeline(id: string, q: TimelineQuery = {}): Promise<TimelinePage> {
  return apiFetch<TimelinePage>(`/estates/${id}/timeline${toQueryString(q)}`)
}

/** §9 — EST-09 pre-scoped to this owner. */
export function getEstateAnalytics(id: string): Promise<EstateAnalytics> {
  return apiFetch<EstateAnalytics>(`/estates/${id}/analytics`)
}

/** §7 — paginated Deliveries tab, default window last 90 days. */
export function getDeliveries(
  id: string,
  q: DateRangeQuery = {},
): Promise<PaginatedResult<CollectionRecord>> {
  return apiFetch<PaginatedResult<CollectionRecord>>(`/estates/${id}/deliveries${toQueryString(q)}`)
}

/** §7 — paginated Payments tab, default window last 90 days. */
export function getPayments(id: string, q: DateRangeQuery = {}): Promise<PaginatedResult<Settlement>> {
  return apiFetch<PaginatedResult<Settlement>>(`/estates/${id}/payments${toQueryString(q)}`)
}

/** §7 — paginated Advances tab, default window last 90 days. */
export function getAdvancesFor(
  id: string,
  q: DateRangeQuery = {},
): Promise<PaginatedResult<EstateAdvance>> {
  return apiFetch<PaginatedResult<EstateAdvance>>(`/estates/${id}/advances${toQueryString(q)}`)
}

/**
 * EST-03 amended — paginated Fertilizer tab, default window last 90 days.
 * The Timeline's Fertilizer entries' `recordHref` deep-links here.
 */
export function getFertilizerFor(
  id: string,
  q: DateRangeQuery = {},
): Promise<PaginatedResult<EstateFertilizerRecord>> {
  return apiFetch<PaginatedResult<EstateFertilizerRecord>>(`/estates/${id}/fertilizer${toQueryString(q)}`)
}
