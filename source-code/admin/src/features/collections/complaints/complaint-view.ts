import type { BadgeTone } from '@/components/ui/StatusBadge'
import type { ModuleKey, PermissionLevel } from '@/types'
import type { ComplaintHistoryEntry, ComplaintKind, ComplaintStatus } from './types'

/* Complaints (#208): the page's words and filters, kept apart so they can be tested. */

export const KIND_LABEL: Record<ComplaintKind, string> = {
  weight: 'Weight',
  fertilizer: 'Fertilizer',
}

/** Each kind follows its own module's permissions. */
export const KIND_MODULE: Record<ComplaintKind, ModuleKey> = {
  weight: 'collection',
  fertilizer: 'fertilizer',
}

/** The kinds this user may see (view on the kind's module), in a fixed order. */
export function visibleKinds(can: (m: ModuleKey, level: PermissionLevel) => boolean): ComplaintKind[] {
  return (['weight', 'fertilizer'] as const).filter((k) => can(KIND_MODULE[k], 'view'))
}

export const STATUS_LABEL: Record<ComplaintStatus, string> = {
  open: 'Open',
  acknowledged: 'Acknowledged',
  resolved: 'Resolved',
}

export const STATUS_TONE: Record<ComplaintStatus, BadgeTone> = {
  open: 'danger',
  acknowledged: 'warning',
  resolved: 'success',
}

/** The list's status filter: "Not resolved" (open or acknowledged) is the default. */
export const STATUS_FILTERS = [
  { value: 'unresolved', label: 'Not resolved' },
  { value: 'open', label: 'Open' },
  { value: 'acknowledged', label: 'Acknowledged' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'all', label: 'All' },
] as const

export interface ComplaintFilters {
  status: string
  /** '' = every kind the user may see */
  type: '' | ComplaintKind
  estateId: string
  from: string
  to: string
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

export function readComplaintFilters(p: URLSearchParams): ComplaintFilters {
  const status = p.get('status') ?? 'unresolved'
  const type = p.get('type')
  const day = (k: string) => {
    const v = p.get(k) ?? ''
    return DAY.test(v) ? v : ''
  }
  return {
    status: STATUS_FILTERS.some((f) => f.value === status) ? status : 'unresolved',
    type: type === 'weight' || type === 'fertilizer' ? type : '',
    estateId: /^\d+$/.test(p.get('estateId') ?? '') ? p.get('estateId')! : '',
    from: day('from'),
    to: day('to'),
  }
}

/** URL params for the filters; the default status is left out so the plain link stays short. */
export function complaintParams(f: ComplaintFilters): URLSearchParams {
  const p = new URLSearchParams()
  if (f.status && f.status !== 'unresolved') p.set('status', f.status)
  if (f.type) p.set('type', f.type)
  if (f.estateId) p.set('estateId', f.estateId)
  if (f.from) p.set('from', f.from)
  if (f.to) p.set('to', f.to)
  return p
}

/** What the server is asked for ("all" sends no status). */
export function complaintQuery(f: ComplaintFilters) {
  return {
    status: f.status === 'all' ? undefined : f.status,
    type: f.type || undefined,
    estateId: f.estateId || undefined,
    from: f.from || undefined,
    to: f.to || undefined,
  }
}

export function historyLabel(e: ComplaintHistoryEntry): string {
  switch (e.kind) {
    case 'raised-system':
      return 'Raised by grading'
    case 'raised-person':
      return 'Raised'
    case 'acknowledged':
      return 'Acknowledged'
    case 'resolved':
      return 'Resolved'
    case 'closed-regrade':
      return 'Closed by regrading'
  }
}

/** "by S. Fernando (Officer)"; grading's own entry names who graded the delivery. */
export function historyBy(e: ComplaintHistoryEntry): string {
  const who = e.role ? `${e.by} (${e.role})` : e.by
  return e.kind === 'raised-system' ? `· graded by ${who}` : `by ${who}`
}

/** "+2.5 kg" / "−12 kg": factory minus estate. */
export function signedKg(kg: number): string {
  const abs = Math.abs(kg).toLocaleString('en-LK', { maximumFractionDigits: 2 })
  return kg > 0 ? `+${abs} kg` : kg < 0 ? `−${abs} kg` : '0 kg'
}

/** A real complaint id ('C-12'); 'unfiled' and old placeholders have no page. */
export const isComplaintId = (id: string) => /^C-\d+$/.test(id)
