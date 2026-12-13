import { expect, test, type Page } from '@playwright/test'

/*
  Agent Dispatch — Table / Map (Dispatch-Map addendum). Run against a database where
  `npm run seed:today-pings` has given two agents a shift and GPS fixes for today, so the map has
  agent markers; stops depend on the day's records.
*/

async function ready(page: Page) {
  await page.locator('main h1').first().waitFor()
  await page.locator('main .animate-spin').first().waitFor({ state: 'detached', timeout: 30_000 }).catch(() => {})
}

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

test('summary cards filter the table; the filter is kept in the URL and across the Table / Map toggle', async ({ page }) => {
  await page.goto('/collections/dispatch')
  await ready(page)
  const cards = page.getByRole('group', { name: 'Filter by' })
  await expect(cards.getByRole('button')).toHaveCount(6)

  await cards.getByRole('button', { name: /^On route/ }).click()
  await expect(page).toHaveURL(/card=onRoute/)
  await expect(cards.getByRole('button', { name: /^On route/ })).toHaveAttribute('aria-pressed', 'true')

  await page.getByRole('button', { name: 'Map', exact: true }).click()
  await expect(page).toHaveURL(/view=map/)
  await expect(page).toHaveURL(/card=onRoute/)
  await expect(page.locator('.leaflet-container')).toBeVisible()

  await page.getByRole('button', { name: 'Table', exact: true }).click()
  await expect(page).not.toHaveURL(/view=map/)
  await expect(page).toHaveURL(/card=onRoute/)

  // a reload keeps the view and the filter
  await page.reload()
  await ready(page)
  await expect(cards.getByRole('button', { name: /^On route/ })).toHaveAttribute('aria-pressed', 'true')
})

test('the map draws agent markers at today’s fixes, a legend, and layer switches', async ({ page }) => {
  await page.goto('/collections/dispatch?view=map')
  await ready(page)
  await expect(page.locator('.leaflet-container')).toBeVisible()
  // markers (or clusters of them) for the agents with a fix today
  await expect(page.locator('.dispatch-marker, .marker-cluster').first()).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText('Approximate path').first()).toBeVisible()

  // switching positions off removes the agent markers, and the URL says so
  // (click, then wait: the box follows the URL, which updates a moment later)
  const positions = page.getByRole('checkbox', { name: 'Agent positions' })
  await positions.click()
  await expect(page).toHaveURL(/hide=positions/)
  await expect(positions).not.toBeChecked()
})

test('a row opens the agent’s details; on a phone it is a bottom sheet', async ({ page }) => {
  await page.goto('/collections/dispatch')
  await ready(page)
  await page.getByTestId('dispatch-table').locator('tbody tr').first().click()
  const panel = page.getByRole('complementary', { name: /— today$/ })
  await expect(panel).toBeVisible()
  await expect(panel.getByText('Last GPS')).toBeVisible()
  await expect(panel.getByText('Progress')).toBeVisible()
  await panel.getByRole('button', { name: 'Close details' }).click()
  await expect(panel).toBeHidden()

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/collections/dispatch?view=map')
  await ready(page)
  await expect(page.locator('.leaflet-container')).toBeVisible()
  expect(await noSidewaysScroll(page)).toBe(true)
  // open an agent from the phone cards' route: switch to the table (cards) and pick one
  await page.getByRole('button', { name: 'Table', exact: true }).click()
  await page.getByTestId('agent-cards').locator('li button').first().click()
  const sheet = page.getByRole('complementary', { name: /— today$/ })
  await expect(sheet).toBeVisible()
  const box = await sheet.boundingBox()
  const vp = page.viewportSize()!
  // anchored to the bottom, full width
  expect(Math.round(box!.y + box!.height)).toBeGreaterThanOrEqual(vp.height - 2)
  expect(box!.width).toBeGreaterThanOrEqual(vp.width - 2)
  expect(await noSidewaysScroll(page)).toBe(true)
})
