import { expect, test, type BrowserContext, type Page } from '@playwright/test'

/*
  Portal idle sign-out across tabs (Users-Roles-Addendum §4b). Every test uses a session of its
  own (never the suite's shared token, which signing out would end) and two tabs in one browser
  context, so they share localStorage like real tabs. The fake clock moves only the browser's
  time; the server's real clock doesn't move, which is exactly what test 1 relies on.
*/

test.use({ storageState: { cookies: [], origins: [] } })

const API = process.env.E2E_API_URL ?? 'http://localhost:3001'
const MIN = 60_000
const IDLE = 'Signed out after 60 minutes of inactivity.'

/** A fresh session through the API (no UI sign-in, to stay under the sign-in limit). */
async function signIn(phone: string): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${API}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone, password: process.env.E2E_PASS }),
    })
    if (res.status === 429 && attempt < 3) {
      await new Promise((r) => setTimeout(r, 61_000))
      continue
    }
    expect(res.ok, `sign-in for ${phone}: HTTP ${res.status}`).toBe(true)
    return ((await res.json()) as { accessToken: string }).accessToken
  }
}

/** Two tabs of one browser, both signed in with `token` and showing the dashboard. */
async function twoTabs(context: BrowserContext, page: Page, token: string): Promise<[Page, Page]> {
  await page.goto('/login')
  await page.evaluate((t) => localStorage.setItem('harboost.token', t), token)
  const b = await context.newPage()
  for (const p of [page, b]) {
    await p.goto('/')
    await p.locator('main h1').first().waitFor()
  }
  return [page, b]
}

const warning = (p: Page) => p.getByRole('dialog', { name: 'Are you still there?' })
const activity = (p: Page) => p.waitForResponse((r) => r.url().endsWith('/auth/activity') && r.request().method() === 'POST')

test('tabs share activity and the warning; the server re-check keeps a live session', async ({ context, page }) => {
  await context.clock.install()
  const [a, b] = await twoTabs(context, page, await signIn(process.env.E2E_USER!))

  // 30 minutes on, the user clicks in tab A: a heartbeat
  await context.clock.fastForward(30 * MIN)
  const beat = activity(a)
  await a.locator('main h1').first().click()
  expect((await beat).status()).toBe(200)

  // 59.5 minutes after sign-in but 29.5 after A's click: tab B doesn't warn
  await context.clock.fastForward(29.5 * MIN)
  await context.clock.runFor(2000)
  await expect(warning(b)).toBeHidden()
  await expect(warning(a)).toBeHidden()

  // 2 minutes left: both tabs warn; "Stay signed in" in B closes both
  await context.clock.fastForward(28.5 * MIN)
  await context.clock.runFor(2000)
  await expect(warning(a)).toBeVisible()
  await expect(warning(b)).toBeVisible()
  const stay = activity(b)
  await warning(b).getByRole('button', { name: 'Stay signed in' }).click()
  expect((await stay).status()).toBe(200)
  await context.clock.runFor(2000)
  await expect(warning(a)).toBeHidden()
  await expect(warning(b)).toBeHidden()

  // Past the limit by the browser's clock only. Each tab asks the server first
  // (GET /auth/session); the server still holds the session, so nobody is signed out.
  const checkedA = a.waitForResponse((r) => r.url().endsWith('/auth/session'))
  const checkedB = b.waitForResponse((r) => r.url().endsWith('/auth/session'))
  await context.clock.fastForward(61 * MIN)
  await context.clock.runFor(2000)
  expect((await checkedA).status()).toBe(200)
  expect((await checkedB).status()).toBe(200)
  await context.clock.runFor(3000)
  for (const p of [a, b]) {
    await expect(p).not.toHaveURL(/\/login/)
    await expect(warning(p)).toBeHidden()
  }
  expect(await a.evaluate(() => localStorage.getItem('harboost.token'))).not.toBeNull()
})

test('when the server refuses the session in one tab, every tab signs out and says why', async ({ context, page }) => {
  const [a, b] = await twoTabs(context, page, await signIn(process.env.E2E_MANAGER ?? '0771234569'))
  // only tab A hears it (as when A's timer ran out first and the server confirmed the idle end)
  await a.route('**/auth/me', (route) =>
    route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ statusCode: 401, code: 'SESSION_IDLE', message: IDLE }) }),
  )
  await a.reload()
  await expect(a).toHaveURL(/\/login/)
  await expect(a.getByText(IDLE)).toBeVisible()
  // tab B made no request of its own, yet it signs out too and gives the same reason
  await expect(b).toHaveURL(/\/login/)
  await expect(b.getByText(IDLE)).toBeVisible()
})

test('a tab whose timer runs out signs out when the server confirms the session ended', async ({ context, page }) => {
  await context.clock.install()
  const [a, b] = await twoTabs(context, page, await signIn(process.env.E2E_MANAGER ?? '0771234569'))
  await context.route('**/auth/session', (route) =>
    route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ statusCode: 401, code: 'SESSION_IDLE', message: IDLE }) }),
  )
  const asked = a.waitForRequest((r) => r.url().endsWith('/auth/session'))
  await context.clock.fastForward(61 * MIN)
  await context.clock.runFor(3000)
  await asked
  for (const p of [a, b]) {
    await expect(p).toHaveURL(/\/login/)
    await expect(p.getByText(IDLE)).toBeVisible()
  }
})

test('signing out in one tab signs out every tab, and the server ends the session', async ({ context, page }) => {
  const token = await signIn(process.env.E2E_OFFICER ?? '0771234568')
  const [a, b] = await twoTabs(context, page, token)
  await a.goto('/profile')
  await a.getByRole('button', { name: 'Logout', exact: true }).click()
  await expect(a).toHaveURL(/\/login$/)
  await expect(b).toHaveURL(/\/login$/)
  // a plain sign-out gives no "inactivity" reason
  await expect(b.getByText(/Signed out after/)).toHaveCount(0)
  const res = await fetch(`${API}/auth/me`, { headers: { Authorization: `Bearer ${token}` } })
  expect(res.status).toBe(401)
  expect(((await res.json()) as { code?: string }).code).toBe('SESSION_ENDED')
})
