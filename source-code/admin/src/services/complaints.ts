import { apiFetch } from '@/lib/api'
import type { Complaint, ComplaintRow } from '@/features/collections/complaints/types'

/* Weight complaints (#208): read with Collections view; raise, acknowledge and resolve with edit. */

export interface ComplaintQuery {
  status?: string
  estateId?: string
  from?: string
  to?: string
}

export function list(q: ComplaintQuery = {}): Promise<ComplaintRow[]> {
  const params = new URLSearchParams(Object.entries(q).filter(([, v]) => !!v) as [string, string][])
  const qs = params.toString()
  return apiFetch<ComplaintRow[]>(`/collections/complaints${qs ? `?${qs}` : ''}`)
}

export function get(id: string): Promise<Complaint> {
  return apiFetch<Complaint>(`/collections/complaints/${encodeURIComponent(id)}`)
}

/** An open complaint on the delivery is returned instead of a new one (created: false). */
export function raise(deliveryId: string, description: string): Promise<{ created: boolean; complaint: Complaint }> {
  return apiFetch(`/collections/${encodeURIComponent(deliveryId)}/complaints`, {
    method: 'POST',
    body: JSON.stringify({ description }),
  })
}

export function acknowledge(id: string): Promise<Complaint> {
  return apiFetch<Complaint>(`/collections/complaints/${encodeURIComponent(id)}/acknowledge`, { method: 'POST' })
}

export function resolve(id: string, note: string): Promise<Complaint> {
  return apiFetch<Complaint>(`/collections/complaints/${encodeURIComponent(id)}/resolve`, {
    method: 'POST',
    body: JSON.stringify({ note }),
  })
}
