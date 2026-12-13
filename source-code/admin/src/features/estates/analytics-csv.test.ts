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
  factoryAvgMonthlyKg: 1200,
  factoryAvgSuperPct: 55,
  deliveredVsAvgPct: null,
}

describe('Estate analytics CSV (EST-09 export)', () => {
  it('summary figures, then the revenue trend month by month', () => {
    const lines = analyticsCsv(a).split('\r\n')
    // a name with a comma is quoted
    expect(lines[0]).toBe('Estate,"Hatale, Upper (EST-0007)"')
    expect(lines[1]).toBe('Average monthly deliveries (kg),1450.5')
    expect(lines[2]).toBe('Super grade share (%),62')
    // no comparison → an empty cell, never 0
    expect(lines[5]).toBe('Deliveries vs factory average (%),')
    expect(lines[6]).toBe('')
    expect(lines.slice(7)).toEqual(['Month,Revenue (Rs.)', 'Sep 2026,120500', 'Oct 2026,98000'])
  })
  it('names the file after the estate and the day', () => {
    expect(analyticsFilename(a, '2026-12-03')).toBe('estate-analytics-EST-0007-2026-12-03.csv')
  })
})
