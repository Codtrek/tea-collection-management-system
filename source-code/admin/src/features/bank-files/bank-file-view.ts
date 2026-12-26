import { periodOf, readMonth, shiftMonth } from '@/lib/month'
import type { BadgeTone } from '@/components/ui/StatusBadge'
import type { BankFile, BankFileFormat, BankFileStatus, LeaveOutReason, PayeeType } from './types'

/* Pure helpers for the bank payment file screens (tested in bank-file-view.test.ts). */

export const PAYEE_LABEL: Record<PayeeType, string> = { owners: 'Estate owners', staff: 'Staff' }

export const STATUS: Record<BankFileStatus, { label: string; tone: BadgeTone }> = {
  active: { label: 'Active', tone: 'success' },
  cancel_requested: { label: 'Cancel waiting', tone: 'warning' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
}

export const LEAVE_OUT_OPTIONS: { value: LeaveOutReason; label: string }[] = [
  { value: 'paid_another_way', label: 'Already paid another way' },
  { value: 'details_being_checked', label: 'Bank details being checked' },
  { value: 'on_hold', label: 'On hold' },
  { value: 'other', label: 'Other' },
]

/** The create page for a payee type and month; without a month it opens on last month. */
export function newBankFilePath(type: PayeeType, month: string | null): string {
  return `/bank-files/new?type=${type}${month ? `&month=${month}` : ''}`
}

/** What the create page shows, from its URL. Payments are made after a month ends, so last month by default. */
export function readScope(params: URLSearchParams, thisMonth: string): { type: PayeeType; month: string } {
  return {
    type: params.get('type') === 'staff' ? 'staff' : 'owners',
    month: readMonth(params.get('month'), thisMonth, shiftMonth(thisMonth, -1)),
  }
}

export const isEarlier = (next: string, current: string | null): boolean => current !== null && next < current

/** Why this start month could lead to paying someone twice, or null. */
export function startMonthWarning(next: string, current: string | null, thisMonth: string): string | null {
  if (isEarlier(next, current)) {
    return `Payments from ${periodOf(next)} to ${periodOf(shiftMonth(current!, -1))} may already be paid. If they go into a file, people can be paid twice. Leave out every payment that was already made.`
  }
  if (current === null && next < shiftMonth(thisMonth, -1)) {
    return `Payments from ${periodOf(next)} onwards may already be paid. If they go into a file, people can be paid twice. Leave out every payment that was already made.`
  }
  return null
}

export function downloadName(file: Pick<BankFile, 'type' | 'month' | 'number'>, format: BankFileFormat): string {
  return `bank-payments-${file.type}-${file.month}-${file.number}.${format}`
}

export const paymentCount = (n: number): string => `${n} payment${n === 1 ? '' : 's'}`
