import type { BadgeTone } from '@/components/ui/StatusBadge'
import type { MembershipRequestRow, MembershipStatus } from './types'

/*
  The Estate Requests queue's filters live in the URL (the dashboard and audit-log links open a
  filtered view or one request): ?status=pending|approved|rejected|suspended|all, ?q=, ?waiting=1
  (rejected, still inside the waiting period) and ?request=<id> (the open side panel).
*/

export type QueueTab = 'pending' | 'approved' | 'rejected' | 'suspended' | 'all'

export const QUEUE_TABS: { id: QueueTab; label: string }[] = [
  { id: 'pending', label: 'Pending' },
  { id: 'approved', label: 'Approved' },
  { id: 'rejected', label: 'Rejected' },
  { id: 'suspended', label: 'Suspended' },
  { id: 'all', label: 'All' },
]

export interface QueueFilters {
  tab: QueueTab
  search: string
  waitingOnly: boolean
  request: number | null
}

const isTab = (v: string | null): v is QueueTab => QUEUE_TABS.some((t) => t.id === v)

export function readQueueFilters(params: URLSearchParams): QueueFilters {
  const status = params.get('status')
  const request = Number(params.get('request'))
  return {
    tab: isTab(status) ? status : 'pending',
    search: params.get('q') ?? '',
    waitingOnly: params.get('waiting') === '1',
    request: Number.isInteger(request) && request > 0 ? request : null,
  }
}

/** Only non-default values are written, so the plain page URL stays clean. */
export function queueParams(f: QueueFilters): URLSearchParams {
  const p = new URLSearchParams()
  if (f.tab !== 'pending') p.set('status', f.tab)
  if (f.search.trim()) p.set('q', f.search)
  if (f.waitingOnly && f.tab === 'rejected') p.set('waiting', '1')
  if (f.request !== null) p.set('request', String(f.request))
  return p
}

const inTab = (r: MembershipRequestRow, tab: QueueTab) => tab === 'all' || r.status === tab

export function tabCounts(rows: MembershipRequestRow[]): Record<QueueTab, number> {
  return Object.fromEntries(QUEUE_TABS.map((t) => [t.id, rows.filter((r) => inTab(r, t.id)).length])) as Record<
    QueueTab,
    number
  >
}

/** The rows a tab shows, in the server's order (pending first, oldest first; then newest decision). */
export function queueRows(rows: MembershipRequestRow[], f: QueueFilters): MembershipRequestRow[] {
  const q = f.search.trim().toLowerCase()
  const digits = q.replace(/\D/g, '')
  return rows.filter((r) => {
    if (!inTab(r, f.tab)) return false
    if (f.tab === 'rejected' && f.waitingOnly && !r.waiting) return false
    if (!q) return true
    return (
      [r.estateName, r.estateId, r.ownerName, r.location].some((v) => v.toLowerCase().includes(q)) ||
      (digits.length >= 3 && r.ownerPhone.replace(/\D/g, '').includes(digits))
    )
  })
}

/** "They can ask again on …" for a rejection decided now. */
export function reapplyDateFrom(now: Date, waitDays: number): Date {
  return new Date(now.getTime() + waitDays * 86_400_000)
}

export const MEMBERSHIP_TONE: Record<MembershipStatus, BadgeTone> = {
  pending: 'submitted',
  approved: 'approved',
  rejected: 'danger',
  left: 'neutral',
  suspended: 'warning',
}

export const PAYOUT_LABEL = { bank: 'Bank transfer', cash: 'Cash' } as const
