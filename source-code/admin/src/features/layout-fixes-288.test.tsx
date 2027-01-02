import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { SummaryCard } from '@/components/data/SummaryCard'
import { ScheduleTable } from './advances/ScheduleTable'
import advanceDetail from './estates/EstateAdvanceDetailPage.tsx?raw'
import settlementDetail from './estates/SettlementDetailPage.tsx?raw'
import employeeDetail from './employees/EmployeeDetailPage.tsx?raw'
import estateAnalytics from './estates/EstateAnalyticsPage.tsx?raw'

/*
  Bug hunt #288 #13–#16 (and the analytics cards at 768 px): no page wider than the screen, no
  amount split over two lines. The Playwright sweep measures the pages; these pin the causes.
*/

describe('layout fixes (#288 #13–#16)', () => {
  it('#13: the deduction schedule keeps each amount on one line and scrolls in its own box', () => {
    const html = renderToStaticMarkup(
      <ScheduleTable rows={[{ period: 'June 2026', planned: 40000, deducted: 40000, carried: 0, status: 'Deducted' }]} periodHeader="Period" />,
    )
    expect(html).toMatch(/<div class="overflow-x-auto"><table/)
    expect(html).toContain('<tbody class="whitespace-nowrap">')
  })

  it('#13 / #16: the main column of the advance and settlement pages can shrink below its table', () => {
    for (const src of [advanceDetail, settlementDetail]) {
      expect(src).toContain('xl:grid-cols-[minmax(0,1fr)_360px]')
      expect(src).toContain('flex min-w-0 flex-col gap-4')
      expect(src).not.toContain('xl:grid-cols-[1fr_360px]')
    }
  })

  it('#13: the Advance card keeps its amounts on one line', () => {
    expect(advanceDetail).not.toMatch(/<span className="tabular(?! whitespace-nowrap)[^"]*">\{formatCurrency/)
    expect(advanceDetail.match(/tabular whitespace-nowrap/g)?.length).toBeGreaterThanOrEqual(4)
  })

  it('#16: the deliveries table sits in a scroll box', () => {
    expect(settlementDetail).toMatch(/<div className="overflow-x-auto">\s*<table className="w-full text-sm">\s*<thead[^>]*>\s*<tr>\s*<th className="px-5 py-2 text-left">Delivery<\/th>/)
  })

  it('#14: the employee actions wrap instead of pushing Deactivate out of the card', () => {
    expect(employeeDetail).toMatch(/\{canManage && \(\s*(\/\/[^\n]*\n\s*)?<div className="flex flex-wrap gap-2">/)
  })

  it('#15: a summary card can shrink in a grid (its one-line label no longer sets its width)', () => {
    const html = renderToStaticMarkup(
      <SummaryCard icon={null} label="Items that can't meet pending requests" value="1 of 12" note="Urea" rule="rule" />,
    )
    expect(html).toMatch(/^<div class="relative min-w-0 /)
  })

  it('analytics: two cards across on a tablet, three from 1024 px, comparison figures on one line', () => {
    expect(estateAnalytics).toContain('grid gap-4 sm:grid-cols-2 lg:grid-cols-3')
    expect(estateAnalytics).not.toContain('sm:grid-cols-3')
    expect(estateAnalytics.match(/<dd className="tabular whitespace-nowrap text-right">/g)).toHaveLength(3)
  })
})
