import { mkdirSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'

/*
  Profile (Users-Roles-Addendum §5): real details, own email, and a real password change.
  Needs the backend on E2E_API_URL against a seeded THROWAWAY database: it changes the seeded
  Officer's password (and puts it back), sets and clears emails, and locks the seeded Manager
  for a moment (an Administrator unlocks them at the end). The shared Administrator token from
  global-setup is never touched, so other specs keep working.

  PROFILE_SHOTS=<dir> saves screenshots of each step.
*/
test.describe.configure({ mode: 'serial', timeout: 240_000 })

const API = process.env.E2E_API_URL ?? 'http://localhost:3001'
const ADMIN = process.env.E2E_USER ?? '0771234567'
const OFFICER = process.env.E2E_OFFICER ?? '0771234568'
const MANAGER = process.env.E2E_MANAGER ?? '0771234569'
const PASS = process.env.E2E_PASS ?? ''
const NEW_PASS = 'Profile-e2e-pass-7'
const VIEWPORT = { width: 1280, height: 1240 }
const SHOTS = process.env.PROFILE_SHOTS

async function shot(page: Page, name: string) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  // a tall window instead of fullPage: full-page capture repeats the fixed header mid-page
  await page.screenshot({ path: `${SHOTS}/${name}.png` })
}

/** The API's throttles stay on (5 sign-ins a minute per account and address): wait them out. */
async function withThrottle(send: () => Promise<Response>): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const res = await send()
    if (res.status !== 429 || attempt >= 8) return res
    await new Promise((r) => setTimeout(r, 12_000))
  }
}

function signIn(phone: string, password: string) {
  return withThrottle(() =>
    fetch(`${API}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone, password }),
    }),
  )
}

async function token(phone: string, password = PASS): Promise<string> {
  const res = await signIn(phone, password)
  expect(res.status, `sign in ${phone}`).toBe(201)
  return ((await res.json()) as { accessToken: string }).accessToken
}

function api(tok: string, path: string, init: RequestInit = {}) {
  return withThrottle(() =>
    fetch(`${API}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}`, ...init.headers },
    }),
  )
}

function changePassword(tok: string, currentPassword: string, newPassword: string, confirmPassword = newPassword) {
  return api(tok, '/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
  })
}

async function fillPassword(page: Page, current: string, next: string, confirm = next) {
  await page.getByLabel('Current password', { exact: true }).fill(current)
  await page.getByLabel('New password', { exact: true }).fill(next)
  await page.getByLabel('Repeat new password', { exact: true }).fill(confirm)
  await page.getByRole('button', { name: 'Change Password' }).click()
}

test.describe('Profile', () => {
  test('real details, own email, and a password change that signs out every other session', async ({ browser }) => {
    expect(PASS, 'set E2E_PASS').not.toBe('')
    const admin = await token(ADMIN)
    // a clean start: no emails left over from an earlier run
    await api(admin, '/auth/me', { method: 'PATCH', body: JSON.stringify({ email: null }) })

    // session B: the Officer on "another device"
    const other = await token(OFFICER)
    expect((await api(other, '/auth/me')).status).toBe(200)

    // session A: the Officer signs in in the browser
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: VIEWPORT })
    const page = await ctx.newPage()
    await page.goto('/login')
    await page.getByLabel('Phone number').fill(OFFICER)
    await page.getByRole('textbox', { name: 'Password', exact: true }).fill(PASS)
    await page.getByRole('button', { name: 'Sign In' }).click()
    await expect(page).toHaveURL(/\/dashboard$/)

    await test.step('every detail comes from the server; nothing fake is left', async () => {
      const me = (await (await api(other, '/auth/me')).json()) as Record<string, string | null>
      await page.goto('/profile')
      const details = page.locator('dl')
      await expect(details).toContainText(me.name!)
      await expect(details).toContainText(OFFICER)
      await expect(details).toContainText(me.factory!)
      await expect(details).toContainText(me.nic ?? '—')
      await expect(page.getByText('Ask an administrator to change these.')).toBeVisible()
      await expect(page.getByText('Contact number')).toHaveCount(0)
      await expect(page.getByText('+94 77 123 4567')).toHaveCount(0)
      await expect(page.getByLabel(/photo|avatar/i)).toHaveCount(0)
      await expect(page.getByLabel('Full name')).toHaveCount(0) // read-only text, not a field
      await expect(page.getByText(/Last activity: /)).toBeVisible()
      await expect(page.getByText(/Use 8 to 72 characters, with at least one letter and one number\./)).toBeVisible()
      await shot(page, '01-profile')
    })

    const alert = page.getByRole('alert')
    await test.step('the server refuses a wrong current password', async () => {
      await fillPassword(page, 'Not-my-password-1', NEW_PASS)
      await expect(alert).toHaveText('The current password is incorrect.')
      await shot(page, '02-wrong-current')
    })
    await test.step('a weak password is refused with the rule', async () => {
      await fillPassword(page, PASS, 'weakpassword')
      await expect(alert).toHaveText('Use 8 to 72 characters, with at least one letter and one number.')
      await shot(page, '03-weak')
      // and the server says the same when the browser check is skipped
      const res = await changePassword(other, PASS, 'weakpassword')
      expect(res.status).toBe(400)
    })
    await test.step('the two new passwords must match', async () => {
      await fillPassword(page, PASS, NEW_PASS, NEW_PASS + 'x')
      await expect(alert).toHaveText('The two new passwords don’t match.')
      await shot(page, '04-mismatch')
      expect((await changePassword(other, PASS, NEW_PASS, NEW_PASS + 'x')).status).toBe(400)
    })
    await test.step('the current password cannot be the new one', async () => {
      await fillPassword(page, PASS, PASS)
      await expect(alert).toHaveText('Choose a new password different from the current one.')
      await shot(page, '05-same')
    })

    await test.step('a valid change: this session carries on, every other session is signed out', async () => {
      await fillPassword(page, PASS, NEW_PASS)
      await expect(page.getByRole('status').filter({ hasText: 'Password changed.' })).toHaveText(
        'Password changed. You were signed out on every other device.',
      )
      await shot(page, '06-changed')
      // session B is over
      expect((await api(other, '/auth/me')).status).toBe(401)
      // session A still works: other pages load, and its (new) token is accepted
      await page.goto('/dashboard')
      await expect(page).toHaveURL(/\/dashboard$/)
      await page.goto('/profile')
      await expect(page.locator('dl')).toContainText(OFFICER)
      const here = await page.evaluate(() => localStorage.getItem('harboost.token'))
      expect((await api(here!, '/auth/me')).status).toBe(200)
    })

    await test.step('the old password no longer signs in; the new one does', async () => {
      expect((await signIn(OFFICER, PASS)).status).toBe(401)
      expect((await signIn(OFFICER, NEW_PASS)).status).toBe(201)
    })

    await test.step('own email: saved, still there after a reload; one in use is refused without saying whose', async () => {
      const email = page.getByLabel('Email', { exact: true })
      await email.fill('officer.e2e@example.com')
      await page.getByRole('button', { name: 'Save Changes' }).click()
      await expect(page.getByRole('status').filter({ hasText: 'Email saved.' })).toBeVisible()
      await page.reload()
      await expect(page.getByLabel('Email', { exact: true })).toHaveValue('officer.e2e@example.com')
      await shot(page, '07-email-saved')

      await api(admin, '/auth/me', { method: 'PATCH', body: JSON.stringify({ email: 'admin.e2e@example.com' }) })
      await page.getByLabel('Email', { exact: true }).fill('Admin.E2E@example.com')
      await page.getByRole('button', { name: 'Save Changes' }).click()
      await expect(page.getByText('Another account already uses this email.')).toBeVisible()
      await shot(page, '08-email-taken')
    })

    // put things back for the next run
    const officer = await token(OFFICER, NEW_PASS)
    expect((await changePassword(officer, NEW_PASS, PASS)).status).toBe(201)
    const officerAgain = await token(OFFICER)
    await api(officerAgain, '/auth/me', { method: 'PATCH', body: JSON.stringify({ email: null }) })
    await api(admin, '/auth/me', { method: 'PATCH', body: JSON.stringify({ email: null }) })
    await ctx.close()
  })

  test('5 wrong current passwords lock the account for 15 minutes, like sign-in', async ({ browser }) => {
    const admin = await token(ADMIN)
    const manager = await token(MANAGER)
    const ctx = await browser.newContext({
      viewport: VIEWPORT,
      storageState: {
        cookies: [],
        origins: [{ origin: test.info().project.use.baseURL!, localStorage: [{ name: 'harboost.token', value: manager }] }],
      },
    })
    const page = await ctx.newPage()
    await page.goto('/profile')
    const alert = page.getByRole('alert')
    for (let i = 1; i <= 4; i++) {
      await fillPassword(page, `Wrong-pass-${i}`, NEW_PASS)
      await expect(alert).toHaveText('The current password is incorrect.')
    }
    await fillPassword(page, 'Wrong-pass-5', NEW_PASS)
    await expect(alert).toHaveText('Too many wrong passwords. Try again in 15 minutes.')
    await shot(page, '09-locked')
    // locked like sign-in: even the right password is refused for now
    await fillPassword(page, PASS, NEW_PASS)
    await expect(alert).toContainText('Too many wrong passwords. Try again in')
    expect((await signIn(MANAGER, PASS)).status).toBe(401)
    await ctx.close()

    // an Administrator unlocks the Manager again
    const users = (await (await api(admin, '/admin/users')).json()) as Array<{ id: string; phone: string }>
    const id = users.find((u) => u.phone === MANAGER)!.id
    expect((await api(admin, `/admin/users/${id}/unlock`, { method: 'POST' })).status).toBe(201)
    expect((await signIn(MANAGER, PASS)).status).toBe(201)
  })
})
