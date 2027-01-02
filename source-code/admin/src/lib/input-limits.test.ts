import { describe, expect, it } from 'vitest'
import { exceptionSchema } from '@/features/collections/exception-schema'
import { buildMovementSchema } from '@/features/fertilizer/movement-schema'
import { schema as expenseSchema } from '@/features/reports/expense-entry-schema'
import { maxMessage, moneyMessage, pastDateMessage, type InputLimits } from './input-limits'

/** As `GET /settings/input-limits` returns them (a test fixture, not a copy the portal uses). */
const LIMITS: InputLimits = {
  weightKg: 10_000,
  stockKg: 1_000_000,
  ratePerKg: 100_000,
  chargeRs: 99_999_999.99,
  expenseRs: 100_000_000,
  advanceRs: 10_000_000,
  minMoneyRs: 1,
  payChangePct: 100,
  notesChars: 1000,
  earliestDate: '2000-01-01',
  effective: { salaryAdvanceRs: 50_000, estateAdvanceRs: 100_000 },
}
const TODAY = '2027-01-01'
const issues = (r: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) =>
  (r.error?.issues ?? []).map((i) => `${i.path.join('.')}: ${i.message}`)

describe('the portal says what the server says (bug hunt #288, PR B)', () => {
  it('messages', () => {
    expect(maxMessage('Quantity', 1_000_000, 'kg')).toBe('Quantity can be at most 1,000,000 kg.')
    expect(moneyMessage(0.001, 'Amount', 100, LIMITS)).toBe('Amount can have at most 2 decimals.')
    expect(moneyMessage(0.5, 'Amount', 100, LIMITS)).toBe('Amount must be at least Rs 1.')
    expect(moneyMessage(60_000, 'Amount', LIMITS.effective.salaryAdvanceRs, LIMITS)).toBe(
      'Amount can be at most Rs 50,000.',
    )
    expect(moneyMessage(500, 'Amount', 1000, LIMITS)).toBeNull()
    expect(pastDateMessage('2027-01-02', 'Date', TODAY, LIMITS)).toBe("Date can't be in the future.")
    expect(pastDateMessage('1999-12-31', 'Date', TODAY, LIMITS)).toBe("Date can't be before 1 Jan 2000.")
    expect(pastDateMessage('2026-06-01', 'Date', TODAY, LIMITS)).toBeNull()
  })

  it('until the limits load, the form leaves them to the server', () => {
    expect(moneyMessage(0.5, 'Amount', undefined, undefined)).toBeNull()
    expect(pastDateMessage('1900-01-01', 'Date', TODAY, undefined)).toBeNull()
  })

  it('exception entry: weight, date, reason of only spaces', () => {
    const good = { estateId: 'EST-0001', reportedWeight: 50, date: '2026-12-30', reason: 'Scale broke' }
    expect(issues(exceptionSchema(TODAY, LIMITS).safeParse(good))).toEqual([])
    expect(
      issues(exceptionSchema(TODAY, LIMITS).safeParse({ ...good, reportedWeight: 100_000_000, date: '9999-12-31', reason: '  ' })),
    ).toEqual([
      'reason: Explain why this is logged outside the normal flow',
      'reportedWeight: Weight can be at most 10,000 kg.',
      "date: Date can't be in the future.",
    ])
  })

  it('stock movement: quantity, unit cost, date', () => {
    const good = {
      type: 'Incoming' as const,
      batchId: 'new',
      quantity: 10,
      unit: 'kg' as const,
      date: '2026-12-30',
      item: 'Urea',
      supplier: 'CIC',
      unitCost: 120,
      lotNumber: 'L-1',
      expiryDate: '2028-01-01',
    }
    expect(issues(buildMovementSchema([], TODAY, LIMITS).safeParse(good))).toEqual([])
    expect(
      issues(buildMovementSchema([], TODAY, LIMITS).safeParse({ ...good, quantity: 1e9, unitCost: 1e12, date: '1900-01-01' })),
    ).toEqual([
      'quantity: Quantity can be at most 1,000,000 kg.',
      "date: Date can't be before 1 Jan 2000.",
      'unitCost: Unit cost can be at most Rs 100,000.',
    ])
  })

  it('expense: money, and a date checked only when it changes (an old entry still saves)', () => {
    const good = { date: '2026-12-30', categoryId: '1', amount: 1500, paidVia: 'cash' as const, description: 'Diesel', reason: '' }
    expect(issues(expenseSchema(TODAY, false, LIMITS).safeParse(good))).toEqual([])
    expect(issues(expenseSchema(TODAY, false, LIMITS).safeParse({ ...good, amount: 0.5 }))).toEqual([
      'amount: Amount must be at least Rs 1.',
    ])
    expect(issues(expenseSchema(TODAY, false, LIMITS).safeParse({ ...good, amount: 1e10 }))).toEqual([
      'amount: Amount can be at most Rs 100,000,000.',
    ])
    expect(issues(expenseSchema(TODAY, false, LIMITS).safeParse({ ...good, date: '1999-01-01' }))).toEqual([
      "date: Date can't be before 1 Jan 2000.",
    ])
    // an old entry dated 1999, edited without touching its date
    expect(issues(expenseSchema(TODAY, false, LIMITS, '1999-01-01').safeParse({ ...good, date: '1999-01-01' }))).toEqual([])
  })

  it('the forms never copy a limit by hand: they read it from the server', () => {
    const sources = import.meta.glob(
      [
        '../features/collections/CollectionExceptionEntryPage.tsx',
        '../features/collections/exception-schema.ts',
        '../features/fertilizer/StockMovementEntryPage.tsx',
        '../features/fertilizer/movement-schema.ts',
        '../features/reports/ExpenseEntryPage.tsx',
        '../features/reports/expense-entry-schema.ts',
        '../features/employees/AdvanceRequestPage.tsx',
        '../features/estates/IssueAdvancePage.tsx',
        '../features/employees/PayChangePage.tsx',
      ],
      { query: '?raw', import: 'default', eager: true },
    ) as Record<string, string>
    expect(Object.keys(sources)).toHaveLength(9)
    const copied = /\b(10_?000|1_?000_?000|100_?000|99_?999_?999\.99|100_?000_?000|10_?000_?000)\b|10,000|1,000,000|100,000|2000-01-01/
    for (const [f, src] of Object.entries(sources)) {
      expect({ f, copied: src.match(copied)?.[0] ?? null }).toEqual({ f, copied: null })
      expect(src).toMatch(/useInputLimits|InputLimits/)
    }
  })
})
