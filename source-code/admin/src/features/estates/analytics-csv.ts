import { toCsv } from '@/lib/csv'
import type { EstateAnalytics } from './types'

/*
  EST-09 export: exactly what the page shows for the estate — the summary figures, then the
  revenue trend month by month. Pure (tested); the page hands the text to downloadCsv.
*/
export function analyticsCsv(a: EstateAnalytics): string {
  const summary = toCsv<[string, string | number]>(
    [
      { header: 'Estate', value: (r) => r[0] },
      { header: `${a.estateName} (${a.estateId})`, value: (r) => r[1] },
    ],
    [
      ['Lifetime average per month with deliveries (kg)', a.avgMonthlyKg],
      ['Super grade share (%)', a.gradeSplit.superPct],
      ['Last 6 months per month (kg)', a.last6MonthlyKg],
      ['Factory average last 6 months per month (kg)', a.factoryAvgMonthlyKg],
      ['Factory Super grade share (%)', a.factoryAvgSuperPct],
      ['Deliveries vs factory average (%)', a.deliveredVsAvgPct ?? ''],
    ],
  )
  const trend = toCsv<EstateAnalytics['revenueTrend'][number]>(
    [
      { header: 'Month', value: (r) => r.month },
      { header: 'Revenue (Rs.)', value: (r) => r.revenue },
    ],
    a.revenueTrend,
  )
  return `${summary}\r\n\r\n${trend}`
}

export const analyticsFilename = (a: EstateAnalytics, today: string) => `estate-analytics-${a.estateId}-${today}.csv`
