import { describe, expect, it } from 'vitest'
import { analyticsCsv, analyticsFilename } from './analytics-csv'
import type { EstateAnalytics } from './types'

const a: EstateAnalytics = {
  estateId: 'EST-0007',
  estateName: 'Hatale, Upper',
  revenueTrend: [
    { month: 'Sep 2026', revenue: 120500 },
    { month: 'Oct 2026', revenue: 98000 },
  ],
  gradeSplit: { superPct: 62 },
  avgMonthlyKg: 1450.5,
  last6MonthlyKg: 1300,
  factoryAvgMonthlyKg: 1200,
  factoryAvgSuperPct: 55,
  deliveredVsAvgPct: null,
}

describe('Estate analytics CSV (EST-09 export)', () => {
  it('summary figures, then the revenue trend month by month', () => {
    const lines = analyticsCsv(a).split('\r\n')
    // a name with a comma is quoted
    expect(lines[0]).toBe('Estate,"Hatale, Upper (EST-0007)"')
    // the lifetime figure is labelled as such, apart from the two that are compared (#288, #10)
    expect(lines[1]).toBe('Lifetime average per month with deliveries (kg),1450.5')
    expect(lines[2]).toBe('Super grade share (%),62')
    expect(lines[3]).toBe('Last 6 months per month (kg),1300')
    expect(lines[4]).toBe('Factory average last 6 months per month (kg),1200')
    // no comparison → an empty cell, never 0
    expect(lines[6]).toBe('Deliveries vs factory average (%),')
    expect(lines[7]).toBe('')
    expect(lines.slice(8)).toEqual(['Month,Revenue (Rs.)', 'Sep 2026,120500', 'Oct 2026,98000'])
  })
  it('names the file after the estate and the day', () => {
    expect(analyticsFilename(a, '2026-12-03')).toBe('estate-analytics-EST-0007-2026-12-03.csv')
  })
})
