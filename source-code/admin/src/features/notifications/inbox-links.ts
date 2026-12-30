import type { ModuleKey, PermissionLevel } from '@/types'
import { monthOf } from '@/lib/month'

/*
  Where an inbox item leads. The backend stores only what the item is about (ref type + key), never
  a URL, so renaming a route here never breaks old items. A user who can't view the target module
  gets the item without a link rather than a link to a page that would refuse them.
*/

type Can = (module: ModuleKey, level?: PermissionLevel) => boolean

const DAY = /^\d{4}-\d{2}-\d{2}$/
const MONTH = /^\d{4}-\d{2}$/

interface Target {
  /** any one of these at view level is enough */
  modules: ModuleKey[]
  href: (key: string) => string | null
}

const TARGETS: Record<string, Target> = {
  salary_advance: { modules: ['advances'], href: (k) => `/employees/advances/${encodeURIComponent(k)}` },
  estate_advance: { modules: ['estateAdvances'], href: (k) => `/estates/advances/${encodeURIComponent(k)}` },
  pay_change: { modules: ['payRates'], href: () => '/employees/pay-rates' },
  holidays: {
    modules: ['holidayCalendar', 'holidayStatutory', 'attendance'],
    href: (k) => (DAY.test(k) ? `/holidays?month=${k.slice(0, 7)}` : '/holidays'),
  },
  payroll_period: {
    modules: ['payroll'],
    // the key is the processed period ("October 2026"), or "all" for a run over every pending month
    href: (k) => {
      const month = monthOf(k)
      return month ? `/employees/payroll?month=${month}` : '/employees/payroll'
    },
  },
  settlement_month: {
    modules: ['estateOwners'],
    href: (k) => (MONTH.test(k) ? `/estates/settlements?month=${k}` : '/estates/settlements'),
  },
  bank_file: { modules: ['bankFiles'], href: (k) => `/bank-files/${encodeURIComponent(k)}` },
  delivery: { modules: ['collection'], href: (k) => `/collections/${encodeURIComponent(k)}` },
  complaint: { modules: ['collection', 'fertilizer'], href: (k) => `/collections/complaints/${encodeURIComponent(k)}` },
  // #175: a batch close to expiry — its batch page
  fertilizer_batch: { modules: ['fertilizer'], href: (k) => `/fertilizer/${encodeURIComponent(k)}` },
}

export function inboxLink(ref: { type: string; key: string } | null, can: Can): string | null {
  if (!ref) return null
  const target = TARGETS[ref.type]
  if (!target || !target.modules.some((m) => can(m, 'view'))) return null
  return target.href(ref.key)
}

/** The bell's badge: the count, capped so it fits the dot. */
export function unreadBadge(unread: number): string | null {
  if (unread <= 0) return null
  return unread > 9 ? '9+' : String(unread)
}
