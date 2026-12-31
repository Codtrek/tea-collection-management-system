import { describe, expect, it } from 'vitest'
import type { ModuleKey } from '@/types'
import { inboxLink, unreadBadge } from './inbox-links'
import { INBOX_REFRESH } from './inbox-queries'

const canAll = () => true
const canOnly =
  (...modules: ModuleKey[]) =>
  (m: ModuleKey) =>
    modules.includes(m)

describe('inboxLink', () => {
  it('maps every reference type the backend writes to its page', () => {
    expect(inboxLink({ type: 'salary_advance', key: 'EMP-ADV-0231' }, canAll)).toBe('/employees/advances/EMP-ADV-0231')
    expect(inboxLink({ type: 'estate_advance', key: '12' }, canAll)).toBe('/estates/advances/12')
    expect(inboxLink({ type: 'pay_change', key: '7' }, canAll)).toBe('/employees/pay-rates')
    expect(inboxLink({ type: 'holidays', key: '2027-01-20' }, canAll)).toBe('/holidays?month=2027-01')
    expect(inboxLink({ type: 'payroll_period', key: 'October 2026' }, canAll)).toBe('/employees/payroll?month=2026-10')
    expect(inboxLink({ type: 'payroll_period', key: 'all' }, canAll)).toBe('/employees/payroll')
    expect(inboxLink({ type: 'settlement_month', key: '2026-11' }, canAll)).toBe('/estates/settlements?month=2026-11')
    expect(inboxLink({ type: 'delivery', key: 'COL-0042' }, canAll)).toBe('/collections/COL-0042')
    expect(inboxLink({ type: 'bank_file', key: '12' }, canAll)).toBe('/bank-files/12')
    expect(inboxLink({ type: 'complaint', key: 'C-4' }, canAll)).toBe('/collections/complaints/C-4')
    expect(inboxLink({ type: 'fertilizer_batch', key: 'FB-0010' }, canAll)).toBe('/fertilizer/FB-0010')
  })

  it('escapes keys that go into a path', () => {
    expect(inboxLink({ type: 'delivery', key: 'a/b?c' }, canAll)).toBe('/collections/a%2Fb%3Fc')
  })

  it('gives no link without view permission on the target', () => {
    expect(inboxLink({ type: 'salary_advance', key: 'X' }, canOnly('payroll'))).toBeNull()
    expect(inboxLink({ type: 'settlement_month', key: '2026-11' }, canOnly('estateAdvances'))).toBeNull()
    expect(inboxLink({ type: 'fertilizer_batch', key: 'FB-0010' }, canOnly('collection'))).toBeNull()
  })

  it('accepts any one of the holiday modules', () => {
    expect(inboxLink({ type: 'holidays', key: '2027-01-20' }, canOnly('attendance'))).toBe('/holidays?month=2027-01')
  })

  it('gives no link for no reference or an unknown type', () => {
    expect(inboxLink(null, canAll)).toBeNull()
    expect(inboxLink({ type: 'something_new', key: '1' }, canAll)).toBeNull()
  })
})

describe('unreadBadge', () => {
  it('is hidden at zero and capped at 9+', () => {
    expect(unreadBadge(0)).toBeNull()
    expect(unreadBadge(3)).toBe('3')
    expect(unreadBadge(9)).toBe('9')
    expect(unreadBadge(10)).toBe('9+')
  })
})

describe('INBOX_REFRESH', () => {
  it('refreshes every 60 s and pauses while the tab is hidden', () => {
    expect(INBOX_REFRESH.refetchInterval).toBe(60_000)
    expect(INBOX_REFRESH.refetchIntervalInBackground).toBe(false)
  })
})
