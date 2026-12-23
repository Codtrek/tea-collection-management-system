import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'

/*
  Portal inbox (Administration-Addendum §11). The Administrator declares and then cancels a holiday
  through the API, far in the future so no other spec sees it. That is two real "holiday changed"
  items for every holidayCalendar viewer except the Administrator. The Officer then sees them in
  the bell and on /notifications.
  SHOTS_DIR=<folder> saves the bell, the inbox and the empty state there.
*/

const API = process.env.E2E_API_URL ?? 'http://localhost:3001'
const OFFICER = process.env.E2E_OFFICER ?? '0771234568'
const SHOTS = process.env.SHOTS_DIR

test.use({ viewport: { width: 1440, height: 900 } })
test.setTimeout(90_000)
test.describe.configure({ mode: 'serial' })

// one sign-in per user for the whole file: sign-ins are rate limited
const tokens = new Map<string, Promise<string>>()
function token(phone: string): Promise<string> {
  if (!tokens.has(phone)) {
    tokens.set(
      phone,
      fetch(`${API}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, password: process.env.E2E_PASS }),
      }).then(async (res) => {
        if (!res.ok) throw new Error(`Sign-in as ${phone} failed: HTTP ${res.status}`)
        return ((await res.json()) as { accessToken: string }).accessToken
      }),
    )
  }
  return tokens.get(phone)!
}

async function api(t: string, method: string, url: string, body?: unknown) {
  return fetch(`${API}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

/** Act as the Officer in the browser with the cached token (actAs would sign in again). */
async function asOfficer(page: Page) {
  const t = await token(OFFICER)
  await page.addInitScript((value) => localStorage.setItem('harboost.token', value), t)
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) })
}

// a day in 2031 that differs between runs, so a rerun on the same database doesn't collide
const day = new Date(Date.UTC(2031, 0, 1) + ((Date.now() / 1000) % 300 | 0) * 86_400_000).toISOString().slice(0, 10)
const name = `Inbox e2e ${day}`

test.beforeAll(async () => {
  const admin = await token(process.env.E2E_USER ?? '0771234567')
  const declared = await api(admin, 'POST', '/holidays/declare', {
    from: day,
    to: day,
    name,
    reason: 'Inbox end-to-end check',
    paid: true,
    appliesTo: 'all',
    collectionStops: false,
  })
  expect(declared.status, await declared.clone().text()).toBe(201)
  const { group } = (await declared.json()) as { group: string }
  const cancelled = await api(admin, 'DELETE', `/holidays/declared/${group}`, { reason: 'Inbox end-to-end check' })
  expect(cancelled.status).toBe(200)
})

test('the Officer sees both items in the bell and opens one', async ({ page }) => {
  await asOfficer(page)
  await page.goto('/dashboard')
  const bell = page.getByRole('button', { name: /^Notifications, \d+ unread$/ })
  await expect(bell).toBeVisible({ timeout: 30_000 })
  await bell.click()
  await expect(page.getByRole('button', { name: new RegExp(`Holiday cancelled — ${name}, unread`) })).toBeVisible()
  await expect(page.getByRole('button', { name: new RegExp(`Holiday declared — ${name}, unread`) })).toBeVisible()
  await shot(page, 'inbox-1-bell')

  await page.getByRole('button', { name: 'See all' }).click()
  await expect(page).toHaveURL(/\/notifications$/)
  await expect(page.locator('main h1')).toHaveText('Notifications')
  // the page shows each item's body: the date and the reason
  await expect(page.locator('main').getByText(`${day}: Inbox end-to-end check`)).toBeVisible()
  await shot(page, 'inbox-2-page')

  // opening an item marks it read and goes to the holiday calendar on that month
  await page.getByRole('button', { name: new RegExp(`Holiday declared — ${name}, unread`) }).click()
  await expect(page).toHaveURL(new RegExp(`/holidays\\?month=${day.slice(0, 7)}`))
})

test("another user's item is a 404; the Officer's own read works once", async () => {
  const officer = await token(OFFICER)
  const admin = await token(process.env.E2E_USER ?? '0771234567')
  const list = (await (await api(officer, 'GET', '/notifications')).json()) as { items: { id: number; title: string }[] }
  const item = list.items.find((i) => i.title === `Holiday cancelled — ${name}`)
  expect(item).toBeTruthy()
  expect((await api(admin, 'POST', `/notifications/${item!.id}/read`)).status).toBe(404)
  expect((await api(officer, 'POST', `/notifications/${item!.id}/read`)).status).toBe(200)
})

test('Unread → Mark all as read leaves the caught-up empty state', async ({ page }) => {
  await asOfficer(page)
  await page.goto('/notifications?show=unread')
  await page.locator('main h1').first().waitFor()
  // wait for the list (or the empty state): the button stays disabled until the count has loaded
  const caughtUp = page.getByText("You're all caught up")
  await page.getByRole('button', { name: /, unread/ }).first().or(caughtUp).waitFor({ timeout: 30_000 })
  const markAll = page.getByRole('button', { name: 'Mark all as read' })
  if (await markAll.isEnabled()) await markAll.click()
  await expect(page.getByText("You're all caught up")).toBeVisible()
  await shot(page, 'inbox-3-caught-up')
})

test('the Administrator who made the change got no item for it', async ({ page }) => {
  const admin = await token(process.env.E2E_USER ?? '0771234567')
  const list = (await (await api(admin, 'GET', '/notifications')).json()) as { total: number; items: { title: string }[] }
  expect(list.items.some((i) => i.title.includes(name))).toBe(false)
  // on a fresh database nothing has been sent to the Administrator yet: the first-run empty state
  if (list.total === 0) {
    await page.goto('/notifications')
    await expect(page.getByText('No notifications yet')).toBeVisible({ timeout: 30_000 })
    await shot(page, 'inbox-4-empty')
  }
})
