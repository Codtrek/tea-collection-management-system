import { expect, type Page } from '@playwright/test'

/*
  Which month a report shows is decided by the SERVER: with no month in the URL the portal sends
  none, and the backend picks the last complete month from its own clock (factory time zone). So
  the report tests read the period from the report response instead of hard-coding a month (they
  broke on 1 Dec 2026, when "October 2026" stopped being the last complete month). The rule itself
  is unit-tested with fixed clocks in backend/src/reports/collection-report-rules.spec.ts.
*/

export interface ReportPeriod {
  /** the server's today, YYYY-MM-DD */
  today: string
  /** YYYY-MM of the period shown */
  month: string
  /** how the page names it, e.g. "November 2026" */
  label: string
  monthsWithData: string[]
}

const LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

export const monthLabel = (key: string) => `${LONG[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`

export function previousMonth(key: string): string {
  const [y, m] = key.split('-').map(Number)
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}

/** Opens a report page and returns the period from the report's own response. */
export async function openReport(page: Page, url: string): Promise<ReportPeriod> {
  const path = new URL(url, 'http://x').pathname.replace(/^\/reports\//, '')
  const api = path === 'expenses' ? '/reports/expenses' : path === 'leaf-purchases' ? '/reports/leaf-purchases' : '/reports/collection'
  // the API call, not the page itself (the portal route has the same path)
  const response = page.waitForResponse(
    (r) =>
      ['fetch', 'xhr'].includes(r.request().resourceType()) &&
      r.request().method() === 'GET' &&
      new URL(r.url()).pathname === api &&
      r.ok(),
  )
  await page.goto(url)
  const body = (await (await response).json()) as {
    today: string
    period: { month: string | null; label: string }
    monthsWithData: string[]
  }
  expect(body.period.month, `${api} returned a month`).not.toBeNull()
  return { today: body.today, month: body.period.month!, label: body.period.label, monthsWithData: body.monthsWithData }
}

/**
 * Opens the report on its default month, which must be the month before the server's today. When
 * that month has no data (e.g. a fresh dev DB later on — the demo data ends 5 Nov 2026), it
 * reopens on the latest complete month that has data, so print / export tests always have rows.
 */
export async function openOnCompleteMonth(page: Page, path: string): Promise<ReportPeriod> {
  const first = await openReport(page, path)
  expect(first.month, 'the default is the last complete month').toBe(previousMonth(first.today.slice(0, 7)))
  expect(first.label).toBe(monthLabel(first.month))
  if (first.monthsWithData.includes(first.month)) return first
  const fallback = [...first.monthsWithData].filter((m) => m < first.today.slice(0, 7)).sort().at(-1)
  expect(fallback, 'needs report data in a complete month: run npm run seed / npm run seed:demo').toBeDefined()
  const p = await openReport(page, `${path}?month=${fallback}`)
  expect(p.month).toBe(fallback)
  return p
}
