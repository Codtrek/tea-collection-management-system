import { describe, expect, it } from 'vitest'
import { textOf } from '@/features/routes/test-render'
import { downloadName, newBankFilePath, readScope, startMonthWarning } from './bank-file-view'
import { CancelPanel } from './BankFileDetailPage'
import { PaysNobodyNotice } from './PaysNobodyNotice'
import type { BankFileDetail } from './types'

describe('the create page’s URL', () => {
  const scope = (url: string) => readScope(new URL(url, 'http://x').searchParams, '2026-12')

  it('opens filled in from Payment Settlements and Payroll', () => {
    expect(scope(newBankFilePath('owners', '2026-10'))).toEqual({ type: 'owners', month: '2026-10' })
    expect(scope(newBankFilePath('staff', '2026-12'))).toEqual({ type: 'staff', month: '2026-12' })
  })

  it('falls back to estate owners and last month, never a future month', () => {
    expect(scope(newBankFilePath('owners', null))).toEqual({ type: 'owners', month: '2026-11' })
    expect(scope('/bank-files/new?type=x&month=2027-01')).toEqual({ type: 'owners', month: '2026-11' })
  })
})

describe('startMonthWarning', () => {
  it('warns when it moves earlier, naming the months', () => {
    expect(startMonthWarning('2026-09', '2026-11', '2026-12')).toContain('from September 2026 to October 2026 may already be paid')
  })
  it('warns when the first start month is before last month', () => {
    expect(startMonthWarning('2026-10', null, '2026-12')).toContain('from October 2026 onwards')
    expect(startMonthWarning('2026-11', null, '2026-12')).toBeNull()
  })
  it('says nothing when it moves later', () => {
    expect(startMonthWarning('2026-12', '2026-11', '2026-12')).toBeNull()
  })
})

it('names the download after its payee type, month and number', () => {
  expect(downloadName({ type: 'owners', month: '2026-11', number: 'BF-00012' }, 'xlsx')).toBe('bank-payments-owners-2026-11-BF-00012.xlsx')
})

it('says plainly that a file pays nobody', () => {
  expect(textOf(<PaysNobodyNotice />)).toBe('Creating this file does not pay anyone or mark anything as paid. Upload it to your bank.')
})

describe('CancelPanel', () => {
  const file = (over: Partial<BankFileDetail> = {}, mine = false): BankFileDetail => ({
    id: 12,
    number: 'BF-00012',
    type: 'owners',
    month: '2026-11',
    period: 'November 2026',
    status: 'cancel_requested',
    count: 1,
    total: 100,
    createdBy: 'Test Admin',
    createdAt: '2026-12-01T04:00:00Z',
    downloads: { count: 2, lastBy: 'Test Admin', lastAt: '2026-12-02T04:00:00Z' },
    cancel: {
      requestedBy: 'Test Admin',
      requestedAt: '2026-12-03T04:00:00Z',
      reason: 'Wrong month',
      requestedByMe: mine,
      decidedBy: null,
      decidedAt: null,
      refusalNote: null,
    },
    lines: [],
    leftOut: [],
    confirmers: 1,
    ...over,
  })
  const text = (f: BankFileDetail, canDecide: boolean) => textOf(<CancelPanel file={f} canDecide={canDecide} onDecide={() => {}} />)

  it('lets a second person decide, and warns about the bank', () => {
    const t = text(file(), true)
    expect(t).toContain('Confirm the cancel')
    expect(t).toContain('downloaded 2 times')
    expect(t).toContain('doesn’t stop a transfer already sent to the bank')
  })
  it('never offers the decision to the person who asked, even with the permission', () => {
    const t = text(file({}, true), true)
    expect(t).not.toContain('Confirm the cancel')
    expect(t).toContain('someone else has to confirm it')
  })
  it('says who is needed when nobody can confirm', () => {
    expect(text(file({ confirmers: 0 }, true), false)).toContain('Nobody can confirm this now')
  })
  it('shows nothing before anyone asked', () => {
    expect(text(file({ status: 'active', cancel: null }), true)).toBe('')
  })
})
