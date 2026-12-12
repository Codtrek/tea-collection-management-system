import { apiFetch } from '@/lib/api'
import type {
  ApprovalOptions,
  ApproveInput,
  MembershipRequestDetail,
  MembershipRequestRow,
} from '@/features/estates/memberships/types'

/* Estate join requests for the signed-in user's factory (server-scoped; another factory's id is 404). */

export function listMemberships(): Promise<MembershipRequestRow[]> {
  return apiFetch<MembershipRequestRow[]>('/estate-memberships')
}

export function getMembership(id: number): Promise<MembershipRequestDetail> {
  return apiFetch<MembershipRequestDetail>(`/estate-memberships/${id}`)
}

export function getApprovalOptions(): Promise<ApprovalOptions> {
  return apiFetch<ApprovalOptions>('/estate-memberships/approval-options')
}

const post = (path: string, body: unknown) =>
  apiFetch<MembershipRequestRow>(`/estate-memberships/${path}`, {
    method: 'POST',
    body: JSON.stringify(body),
  })

export const approveMembership = (id: number, input: ApproveInput) => post(`${id}/approve`, input)

export const rejectMembership = (id: number, reason: string) => post(`${id}/reject`, { reason })

export const allowEarlyRequest = (id: number, reason: string) =>
  post(`${id}/allow-early-request`, { reason })
