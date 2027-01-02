import { apiFetch } from '@/lib/api'
import type {
  ExpiryAlerts,
  FailReason,
  FertilizerBatch,
  FertilizerPrice,
  PurchaseCost,
  FertilizerRequest,
  FertilizerRequestDetail,
  ItemPosition,
  MovementType,
  PaymentMethod,
  StockMovement,
  ItemOpenRequests,
  SupplyItem,
  WriteOffReason,
} from '@/features/fertilizer/types'

export interface CreateBatchInput {
  /** an active item of the factory (Fertilizer → Items); the batch takes its kind */
  item: string
  quantityKg: number
  unit: FertilizerBatch['unit']
  receivedDate: string
  expiryDate: string
  location?: string
  supplier?: string
  lotNumber?: string
  qualityNotes?: string
}

/** FERT-07 — one order: one request per item, sharing an order reference. */
export interface CreateOrderInput {
  estateId: string
  items: Array<{ item: string; quantityKg: number }>
  paymentMethod: PaymentMethod
  reason?: string
}

/** Factory Officer. Partial approval and rejection need a reason (shown to the owner). */
export interface DecideRequestInput {
  decision: 'approve' | 'reject'
  approvedQtyKg?: number
  reason?: string
}

export type { FailReason }

export interface RecordMovementInput {
  type: MovementType
  quantityKg: number
  date: string
  batchId?: string
  notes?: string
  // Incoming — new batch (omit batchId)
  /** an active item of the factory (Fertilizer → Items); the new batch takes its kind */
  item?: string
  unit?: FertilizerBatch['unit']
  supplier?: string
  /** Incoming: Rs per unit of quantity paid — required */
  unitCost?: number
  lotNumber?: string
  expiryDate?: string
  // Outgoing (ad-hoc only — a request's fertilizer leaves through its handover)
  destination?: string
}

export function listBatches(): Promise<FertilizerBatch[]> {
  return apiFetch<FertilizerBatch[]>('/fertilizer/batches')
}

export function getBatch(id: string): Promise<FertilizerBatch> {
  return apiFetch<FertilizerBatch>(`/fertilizer/batches/${id}`)
}

export function createBatch(input: CreateBatchInput): Promise<FertilizerBatch> {
  return apiFetch<FertilizerBatch>('/fertilizer/batches', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

/** Expiry Alerts — expired / within 7 days / within the window, never overlapping. */
export function getExpiryAlerts(): Promise<ExpiryAlerts> {
  return apiFetch<ExpiryAlerts>('/fertilizer/alerts')
}

export interface WriteOffInput {
  reason: WriteOffReason
  /** defaults to everything left in the batch */
  quantityKg?: number
  /** required when the reason is "other" */
  note?: string
}

/** Writes a Write-off movement; refused (409) while an expired batch is still allocated to a request. */
export function writeOffBatch(id: string, input: WriteOffInput): Promise<FertilizerBatch> {
  return apiFetch<FertilizerBatch>(`/fertilizer/batches/${id}/write-off`, { method: 'POST', body: JSON.stringify(input) })
}

export function listPositions(): Promise<ItemPosition[]> {
  return apiFetch<ItemPosition[]>('/fertilizer/positions')
}

export function listRequests(): Promise<FertilizerRequest[]> {
  return apiFetch<FertilizerRequest[]>('/fertilizer/requests')
}

export function getRequest(id: string): Promise<FertilizerRequestDetail> {
  return apiFetch<FertilizerRequestDetail>(`/fertilizer/requests/${id}`)
}

export function createOrder(input: CreateOrderInput): Promise<{ orderRef: string; requests: FertilizerRequestDetail[] }> {
  return apiFetch('/fertilizer/requests', { method: 'POST', body: JSON.stringify(input) })
}

const send = (path: string, method: 'POST' | 'PATCH', body?: unknown) =>
  apiFetch<FertilizerRequestDetail>(`/fertilizer/requests/${path}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  })

export const decideRequest = (id: string, input: DecideRequestInput) => send(`${id}/decide`, 'PATCH', input)
export const managerDecide = (id: string, input: { decision: 'approve' | 'reject'; reason?: string }) =>
  send(`${id}/manager-decide`, 'PATCH', input)
export const markReady = (id: string) => send(`${id}/ready`, 'POST')
/** Re-take a commitment stuck on an expired batch from live stock (FEFO). */
export const moveToLive = (id: string) => send(`${id}/move-to-live`, 'POST')
export const changeDeliveryDate = (id: string, date: string, reason: string) =>
  send(`${id}/delivery-date`, 'PATCH', { date, reason })
export const recordHandover = (id: string, qtyKg: number) => send(`${id}/handover`, 'POST', { qtyKg })
export const checkIn = (id: string, qtyKg: number) => send(`${id}/check-in`, 'POST', { qtyKg })
export const retryDelivery = (id: string, date?: string) => send(`${id}/retry`, 'POST', date ? { date } : {})
export const releaseShortfall = (id: string, reason: string) => send(`${id}/release-shortfall`, 'POST', { reason })
export const cancelRequest = (id: string, reason: string) => send(`${id}/cancel`, 'POST', { reason })
export const setPaymentMethod = (id: string, method: PaymentMethod) => send(`${id}/payment-method`, 'PATCH', { method })
export const recordPayment = (
  id: string,
  input: { amount: number; paidOn: string; method: 'cash' | 'bank'; reference?: string },
) => send(`${id}/payments`, 'POST', input)

export function listPrices(): Promise<FertilizerPrice[]> {
  return apiFetch<FertilizerPrice[]>('/fertilizer/prices')
}

export interface SetPriceInput {
  item: string
  unit: 'kg' | 'bag'
  bagSizeKg?: number
  pricePerUnit: number
  effectiveDate: string
  reason: string
}

/** `itemPrices: edit`. A new version — past prices are never edited. */
export function setPrice(input: SetPriceInput): Promise<FertilizerPrice[]> {
  return apiFetch<FertilizerPrice[]>('/fertilizer/prices', { method: 'POST', body: JSON.stringify(input) })
}

/** Cancel a scheduled price before it starts (reason required). */
export function cancelPrice(id: number, reason: string): Promise<FertilizerPrice[]> {
  return apiFetch<FertilizerPrice[]>(`/fertilizer/prices/${id}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) })
}

/** Average purchase cost per kg from the last 90 days of costed stock-ins. */
export function listPurchaseCosts(): Promise<PurchaseCost[]> {
  return apiFetch<PurchaseCost[]>('/fertilizer/prices/costs')
}

export function listMovements(): Promise<StockMovement[]> {
  return apiFetch<StockMovement[]>('/fertilizer/movements')
}

export function recordMovement(input: RecordMovementInput): Promise<StockMovement> {
  return apiFetch<StockMovement>('/fertilizer/movements', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

/* ── Items (#192) ─────────────────────────────────────────────────── */

export interface SupplyItemInput {
  name: string
  kind: SupplyItem['kind']
  category?: string | null
  description?: string | null
  unit: SupplyItem['unit']
}

/** The factory's items; `fertilizer` or `itemPrices` view. */
export function listItems(): Promise<SupplyItem[]> {
  return apiFetch<SupplyItem[]>('/fertilizer/items')
}

/** `fertilizer: edit`. A name already on the list (capitals and spaces ignored) is a 409. */
export function createItem(input: SupplyItemInput): Promise<SupplyItem> {
  return apiFetch<SupplyItem>('/fertilizer/items', { method: 'POST', body: JSON.stringify(input) })
}

/** `fertilizer: edit`. Only the fields sent change; `active: false` deactivates. */
/** `fertilizer: edit` — the item's open requests, shown before it is deactivated (#192 PR 2). */
export function itemOpenRequests(id: number): Promise<ItemOpenRequests> {
  return apiFetch<ItemOpenRequests>(`/fertilizer/items/${id}/open-requests`)
}

export function updateItem(id: number, patch: Partial<SupplyItemInput> & { active?: boolean }): Promise<SupplyItem> {
  return apiFetch<SupplyItem>(`/fertilizer/items/${id}`, { method: 'PATCH', body: JSON.stringify(patch) })
}
