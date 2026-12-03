import { expect, test, type Page } from '@playwright/test'

/*
  Estate-owner registration verification (Users-Roles-Addendum §12): a sign-up from the app waits
  for an Officer. Sign-ups go through the API with their own X-Forwarded-For address (the API
  trusts our local proxy), so repeated runs never hit the 5-per-hour-per-IP limit.
*/

const API = process.env.E2E_API_URL ?? 'http://localhost:3001'

const rand = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('')
const newOwner = () => {
  const id = rand(6)
  return { name: `E2E Owner ${id}`, phone: `077${rand(7)}`, nic: `1990${rand(8)}`, password: 'Owner-pass-1' }
}
const someIp = () => `198.51.100.${1 + Math.floor(Math.random() * 250)}`

async function register(o: ReturnType<typeof newOwner>) {
  return fetch(`${API}/auth/mobile/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': someIp() },
    body: JSON.stringify({ ...o, confirmPassword: o.password }),
  })
}

async function mobileSignIn(phone: string, password: string) {
  const res = await fetch(`${API}/auth/mobile/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': someIp() },
    body: JSON.stringify({ phone, password }),
  })
  return { status: res.status, body: (await res.json()) as { message?: string; code?: string; accessToken?: string } }
}

async function ready(page: Page) {
  await page.locator('main h1').first().waitFor()
  await page.locator('main .animate-spin').first().waitFor({ state: 'detached', timeout: 30_000 }).catch(() => {})
}

test.use({ viewport: { width: 1440, height: 900 } })

test('a sign-up waits: no token, the clear message only after the right password, then an Officer corrects and verifies it', async ({ page }) => {
  const o = newOwner()
  const res = await register(o)
  expect(res.status).toBe(201)
  const body = (await res.json()) as { status: string; accessToken?: string }
  expect(body.status).toBe('pending')
  expect(body.accessToken).toBeUndefined()

  expect((await mobileSignIn(o.phone, 'Wrong-pass-1')).body.message).toBe('Incorrect phone number or password.')
  const waiting = await mobileSignIn(o.phone, o.password)
  expect(waiting.status).toBe(403)
  expect(waiting.body).toMatchObject({ code: 'REGISTRATION_PENDING' })
  expect(waiting.body.accessToken).toBeUndefined()

  // the dashboard points the Officer at the queue
  await page.goto('/dashboard')
  await ready(page)
  await expect(page.getByText(/Registrations waiting: \d+/)).toBeVisible()

  await page.goto('/estates/registrations')
  await ready(page)
  const row = page.getByRole('row', { name: new RegExp(o.name) })
  await expect(row).toBeVisible()

  // correct a mistyped NIC (needs a reason), then verify
  const fixedNic = `1991${rand(8)}`
  await row.getByRole('button', { name: 'Correct details' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('NIC').fill(fixedNic)
  await expect(dialog.getByRole('button', { name: 'Save corrections' })).toBeDisabled()
  await dialog.getByLabel('Why (required)').fill('NIC mistyped at sign-up')
  await dialog.getByRole('button', { name: 'Save corrections' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(row).toContainText(fixedNic)

  await row.getByRole('button', { name: 'Verify' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Verify' }).click()
  await expect(page.getByText(`${o.name}: verified`)).toBeVisible()
  await expect(row).toHaveCount(0)

  const signedIn = await mobileSignIn(o.phone, o.password)
  expect(signedIn.status).toBe(201)
  expect(signedIn.body.accessToken).toBeTruthy()
  // a verified owner with no estate yet can sign in and register their first one
  const estate = await fetch(`${API}/mobile/estates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${signedIn.body.accessToken}` },
    body: JSON.stringify({ name: `${o.name} Estate`, address: 'Kandapola Rd, Nuwara Eliya', areaAcres: 4 }),
  })
  expect(estate.status).toBe(201)

  // it is listed under the recently verified
  await page.getByRole('tab', { name: 'Verified (30 days)' }).click()
  await expect(page.getByRole('row', { name: new RegExp(o.name) })).toBeVisible()
})

test('reject keeps the sign-up (the app says so); release frees the phone and NIC for the real person', async ({ page }) => {
  const o = newOwner()
  expect((await register(o)).status).toBe(201)

  await page.goto('/estates/registrations')
  await ready(page)
  const row = page.getByRole('row', { name: new RegExp(o.name) })
  await row.getByRole('button', { name: 'Reject' }).click()
  const reject = page.getByRole('dialog')
  await expect(reject.getByRole('button', { name: 'Reject' })).toBeDisabled()
  await reject.getByLabel('Reason (required)').fill('Not a registered supplier')
  await reject.getByRole('button', { name: 'Reject' }).click()
  await expect(page.getByText(`${o.name}: rejected`)).toBeVisible()

  const refused = await mobileSignIn(o.phone, o.password)
  expect(refused.status).toBe(403)
  expect(refused.body).toMatchObject({ code: 'REGISTRATION_REJECTED' })
  // the same phone can't register again while the rejected sign-up holds it
  expect((await register({ ...newOwner(), phone: o.phone })).status).toBe(409)

  await page.getByRole('tab', { name: 'Rejected' }).click()
  const rejected = page.getByRole('row', { name: new RegExp(o.name) })
  await expect(rejected).toContainText('Not a registered supplier')
  await rejected.getByRole('button', { name: 'Release phone & NIC' }).click()
  const release = page.getByRole('dialog')
  await release.getByLabel('Reason (required)').fill('Signed up in K. Perera’s name')
  await release.getByRole('button', { name: 'Release' }).click()
  await expect(page.getByText(`${o.name}: phone and NIC released`)).toBeVisible()
  await expect(rejected).toContainText('Released')

  // the real person can now register that phone and NIC
  expect((await register({ ...newOwner(), phone: o.phone, nic: o.nic })).status).toBe(201)
})
