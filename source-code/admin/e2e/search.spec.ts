import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'

/*
  "Honesty and security": the header's global search is real (GET /search, permission-filtered,
  names / IDs / references only), Estate Analytics exports a real CSV, and sign-in gives one
  neutral answer for an unknown phone and a wrong password.
*/

const API = process.env.E2E_API_URL ?? 'http://localhost:3001'
const ADMIN = process.env.E2E_USER ?? '0771234567'
const PASS = process.env.E2E_PASS ?? ''

async function ready(page: Page) {
  await page.locator('main h1').first().waitFor()
  await page.locator('main .animate-spin').first().waitFor({ state: 'detached', timeout: 30_000 }).catch(() => {})
}

/** Waits out the API's sign-in throttle (5 / min per account). */
async function withThrottle(send: () => Promise<Response>): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const res = await send()
    if (res.status !== 429 || attempt >= 6) return res
    await new Promise((r) => setTimeout(r, 11_000))
  }
}

test.use({ viewport: { width: 1440, height: 900 } })

test('the header searches as you type (from 2 characters) and Enter opens the results page', async ({ page }) => {
  await page.goto('/dashboard')
  await ready(page)
  const box = page.getByRole('searchbox', { name: 'Global search' }).or(page.getByLabel('Global search'))
  await box.fill('P')
  const panel = page.getByRole('region', { name: 'Search results' })
  await expect(panel).toContainText('Type at least 2 characters')
  await box.fill('Perera')
  await expect(panel.getByRole('region', { name: 'Employees' })).toBeVisible()
  await expect(panel.getByRole('link', { name: /N\. Perera/ })).toBeVisible()
  await box.press('Enter')
  await expect(page).toHaveURL(/\/search\?q=Perera$/)
  await expect(page.getByRole('heading', { name: 'Results for "Perera"' })).toBeVisible()
  // a result opens the record
  await page.getByRole('main').getByRole('link', { name: /N\. Perera/ }).click()
  await expect(page).toHaveURL(/\/employees\/EMP-\d{4}$/)
})

test('"View all" opens the module’s own list, already filtered', async ({ page }) => {
  await page.goto('/dashboard')
  await ready(page)
  await page.getByLabel('Global search').fill('Estate')
  const estates = page.getByRole('region', { name: 'Search results' }).getByRole('region', { name: 'Estates & owners' })
  await estates.getByRole('link', { name: /View all \(\d+\)/ }).click()
  await expect(page).toHaveURL(/\/estates\?q=Estate$/)
  await ready(page)
  await expect(page.getByPlaceholder('Search estate, owner or ID…')).toHaveValue('Estate')
})

test('a NIC typed in the box matches nothing (NIC, phone and bank numbers are not searchable)', async ({ page }) => {
  await page.goto('/dashboard')
  await ready(page)
  // a real NIC from the API, so the test doesn't depend on seed values
  const token = await page.evaluate(() => localStorage.getItem('harboost.token'))
  const employees = (await (await fetch(`${API}/employees`, { headers: { Authorization: `Bearer ${token}` } })).json()) as Array<{ nic?: string }>
  const nic = employees.map((e) => e.nic).find((n) => n && /^\d{9}[VvXx]?$|^\d{12}$/.test(n))
  expect(nic, 'an employee with a NIC').toBeDefined()
  await page.goto(`/search?q=${nic}`)
  await ready(page)
  await expect(page.getByText(`No results for "${nic}"`)).toBeVisible()
})

test('Estate Analytics exports a real CSV of what it shows', async ({ page }) => {
  await page.goto('/estates/analytics')
  await ready(page)
  const exportButton = page.getByRole('button', { name: 'Export' })
  await expect(exportButton).toBeEnabled({ timeout: 15_000 })
  const [download] = await Promise.all([page.waitForEvent('download'), exportButton.click()])
  expect(download.suggestedFilename()).toMatch(/^estate-analytics-EST-\d{4}-\d{4}-\d{2}-\d{2}\.csv$/)
  const lines = readFileSync((await download.path())!, 'utf8').replace(/^\uFEFF/, '').split('\r\n')
  expect(lines[0]).toMatch(/^Estate,/)
  expect(lines).toContain('Month,Revenue (Rs.)')
})

test.describe('sign-in', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test('an unknown phone and a wrong password get the same message', async ({ page }) => {
    const messageFor = async (phone: string, password: string) => {
      await page.goto('/login')
      await page.getByLabel('Phone number').fill(phone)
      await page.getByLabel('Password', { exact: true }).fill(password)
      await page.getByRole('button', { name: 'Sign In' }).click()
      const alert = page.getByText('Incorrect phone number or password.')
      await expect(alert).toBeVisible()
      return alert.textContent()
    }
    const unknown = await messageFor('0700000009', 'Whatever-1')
    const wrong = await messageFor(ADMIN, 'Not-the-password-1')
    expect(unknown).toBe(wrong)
    // a correct sign-in resets the admin's failure count, so repeated runs never lock it
    const ok = await withThrottle(() =>
      fetch(`${API}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: ADMIN, password: PASS }),
      }),
    )
    expect(ok.ok).toBe(true)
  })
})
