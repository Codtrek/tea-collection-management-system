import { expect, test, type Browser, type Page } from '@playwright/test'

/*
  The estate owner's whole journey in the owner app (source-code/mobile, exported for the web),
  with the Officer's decision made in the portal (Multi-Factory-Addendum §4):

    sign up → add an estate → ask a factory to take it → the Officer approves → request collection

  plus: a factory not taking new suppliers can't be asked; a rejection shows its reason and the
  date the estate may ask again; with no signal the app keeps the last known status and blocks
  requests until it's back.

  Runs only with E2E_MOBILE_WEB=1 (the `mobile-web` project, see playwright.config.ts), against a
  running backend and a THROWAWAY copy of the dev database: it signs up an owner (the API allows
  5 sign-ups an hour per address) and records decisions that can't be undone.
  SHOTS_DIR=<folder> saves a screenshot of each step there.
*/

const API = process.env.E2E_API_URL ?? 'http://localhost:3001'
const PORTAL = `http://localhost:${process.env.E2E_PORT ?? 5199}`
const PASS = process.env.E2E_PASS ?? 'Password123!'
const ADMIN = process.env.E2E_USER ?? '0771234567'
const OFFICER = process.env.E2E_OFFICER ?? '0771234568'
const OWNER_PASS = 'Journey123!'
const SHOTS = process.env.SHOTS_DIR

const pause = () => new Promise((r) => setTimeout(r, 700)) // under the per-user throttle

async function login(phone: string): Promise<string> {
  await pause()
  const res = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone, password: PASS }),
  })
  expect(res.ok, `login ${phone}`).toBe(true)
  return ((await res.json()) as { accessToken: string }).accessToken
}

async function call<T>(token: string, path: string, init: RequestInit = {}): Promise<{ status: number; body: T }> {
  await pause()
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  })
  return { status: res.status, body: (await res.json().catch(() => null)) as T }
}

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true })
}

/** The owner's saved sign-in, as the app stores it on the web. */
const ownerToken = (page: Page) => page.evaluate(() => localStorage.getItem('accessToken') ?? '')

interface Link {
  id: number
  estateId: number
  factoryId: number
  status: string
  supplierNo: string | null
}

/** The Officer opens the request in the portal's Estate Requests and approves it. */
async function officerApproves(browser: Browser, officer: string, requestId: number, estateName: string) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: { cookies: [], origins: [] } })
  const page = await context.newPage()
  await page.addInitScript((t) => localStorage.setItem('harboost.token', t), officer)
  await page.goto(`${PORTAL}/estates/memberships?request=${requestId}`)
  const panel = page.getByRole('complementary', { name: /join request/ }).filter({ visible: true })
  await expect(panel.getByRole('heading', { name: estateName })).toBeVisible({ timeout: 30_000 })
  const options = (await call<{ nextSupplierNo: string; routes: { id: number; name: string }[] }>(officer, '/estate-memberships/approval-options')).body
  await panel.getByRole('button', { name: 'Approve' }).click()
  const modal = page.getByRole('dialog').filter({ visible: true })
  await expect(modal.getByLabel('Supplier number')).toHaveValue(options.nextSupplierNo)
  if (options.routes.length > 1) await modal.getByLabel('Route').selectOption({ label: options.routes[0].name })
  await modal.getByRole('button', { name: 'Approve supplier' }).click()
  await expect(page.getByText(`${estateName} approved as supplier ${options.nextSupplierNo}`).filter({ visible: true })).toBeVisible()
  await shot(page, '04-officer-approved')
  await context.close()
  return options.nextSupplierNo
}

test.describe.serial('owner journey', () => {
  const tag = Date.now().toString(36).slice(-5)
  const digits = String(Date.now()).slice(-7)
  const phone = `077${digits}`
  const nic = `1990${String(Date.now()).slice(-8)}`
  const estateName = `Journey ${tag} Estate`
  const rejectedName = `Journey ${tag} Hill`
  let officer = ''
  let admin = ''
  let factory = { id: 0, name: '' }

  test.beforeAll(async () => {
    officer = await login(OFFICER)
    admin = await login(ADMIN)
    // the factory takes new suppliers (a stopped switch from an earlier failed run is put back)
    await call(admin, '/admin/factory-profile/accepting', { method: 'PUT', body: JSON.stringify({ accepting: true }) })
  })

  test('sign up, add an estate, ask a factory, Officer approves, request collection', async ({ page, browser }) => {
    test.setTimeout(180_000) // one long journey across two apps
    // Owner screens are guarded by the signed-in role (app/_layout.tsx), so a full page load
    // always starts at the splash screen and lands on Home. Move around the app by its own
    // navigation instead of loading URLs; leaving a screen and coming back refetches it.
    const tab = (label: string) => page.getByText(label, { exact: true }).filter({ visible: true }).last()
    // ── sign up: the account is active at once ──
    await page.goto('/auth/register')
    await page.getByPlaceholder('Kasun Perera').filter({ visible: true }).fill(`Journey Owner ${tag}`)
    await page.getByPlaceholder('077 123 4567').filter({ visible: true }).fill(phone)
    await page.getByPlaceholder('Enter your NIC').filter({ visible: true }).fill(nic)
    await page.getByPlaceholder('Create a password').filter({ visible: true }).fill(OWNER_PASS)
    await page.getByPlaceholder('Re-enter your password').filter({ visible: true }).fill(OWNER_PASS)
    await page.getByRole('button', { name: 'Create account' }).filter({ visible: true }).click()
    await expect(page).toHaveURL(/\/home$/, { timeout: 30_000 })
    await expect(page.getByText('Total factories').filter({ visible: true })).toBeVisible()
    const owner = await ownerToken(page)
    expect(owner).not.toBe('')
    const directory = (await call<{ id: number; name: string; acceptingNewSuppliers: boolean }[]>(owner, '/mobile/factories')).body
    const open = directory.find((f) => f.acceptingNewSuppliers)
    expect(open, 'a factory taking new suppliers').toBeTruthy()
    factory = { id: open!.id, name: open!.name }

    // ── add an estate: not linked to any factory yet ──
    await tab('Estates').click()
    await page.getByRole('button', { name: 'Add estate' }).filter({ visible: true }).click()
    await page.getByLabel('Estate name').filter({ visible: true }).fill(estateName)
    await page.getByLabel('Area in acres').filter({ visible: true }).fill('2.5')
    await page.getByLabel('Estate address').filter({ visible: true }).fill('Pussellawa Road, Ramboda')
    await page.getByRole('button', { name: 'Continue' }).filter({ visible: true }).click()
    await page.getByRole('button', { name: 'Register estate' }).filter({ visible: true }).click()
    await expect(page).toHaveURL(/\/estates$/)
    const card = page.getByRole('button', { name: new RegExp(estateName) }).filter({ visible: true })
    await expect(card).toContainText('Not linked yet')
    await shot(page, '01-estate-not-linked')

    // ── the estate page: no factory, so no collection yet ──
    await card.click()
    await expect(page.getByText('You can request collection once a factory approves this estate.').filter({ visible: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Request collection' }).filter({ visible: true })).toHaveCount(0)

    // ── a factory not taking new suppliers can't be asked ──
    await call(admin, '/admin/factory-profile/accepting', { method: 'PUT', body: JSON.stringify({ accepting: false }) })
    await page.getByRole('button', { name: 'Request to join a factory' }).filter({ visible: true }).click()
    await expect(page).toHaveURL(/\/factories\?estateId=\d+/)
    const factoryCard = page.getByLabel(`Factory ${factory.name}`).filter({ visible: true })
    await expect(factoryCard.getByRole('button', { name: 'Not taking new suppliers' })).toBeDisabled()
    await call(admin, '/admin/factory-profile/accepting', { method: 'PUT', body: JSON.stringify({ accepting: true }) })
    await page.goBack()
    await page.getByRole('button', { name: 'Request to join a factory' }).filter({ visible: true }).click()

    // ── the directory: area, contact, current rates; ask for this estate ──
    await expect(factoryCard.getByText('Current rates (Rs/kg)')).toBeVisible()
    await shot(page, '02-factory-directory')
    await factoryCard.getByRole('button', { name: 'Request to join' }).click()
    await expect(page.getByText(`Ask ${factory.name} to take an estate`).filter({ visible: true })).toBeVisible()
    await page.getByRole('button', { name: 'Ask', exact: true }).filter({ visible: true }).click()
    await expect(page.getByText(`Sent. ${factory.name} will decide on ${estateName}.`).filter({ visible: true })).toBeVisible()
    await page.getByRole('button', { name: 'Close' }).filter({ visible: true }).click()

    // ── back on the estate: Pending ──
    await page.goBack()
    const factories = page.getByLabel('Factories').filter({ visible: true })
    await expect(factories.getByText(factory.name, { exact: true })).toBeVisible()
    await expect(factories.getByText('Pending', { exact: true })).toBeVisible()
    await expect(factories.getByText(`Waiting for ${factory.name} to decide.`)).toBeVisible()
    await shot(page, '03-estate-pending')

    // ── the Officer approves in the portal ──
    const link = (await call<Link[]>(owner, '/mobile/memberships')).body.find((l) => l.factoryId === factory.id)!
    expect(link.status).toBe('pending')
    const supplierNo = await officerApproves(browser, officer, link.id, estateName)

    // ── the owner sees Approved, and the decision in Factory updates ──
    await page.goBack()
    await card.click()
    await expect(factories.getByText('Approved', { exact: true })).toBeVisible()
    await expect(factories.getByText(new RegExp(`Supplier no\\. ${supplierNo}`))).toBeVisible()
    await shot(page, '05-estate-approved')
    await page.goBack()
    await tab('Home').click()
    await page.getByRole('button', { name: 'Notifications, 1 unread' }).filter({ visible: true }).click()
    await expect(page).toHaveURL(/\/notifications$/)
    const update = page.getByRole('button', { name: `Unread. ${factory.name} approved ${estateName}` }).filter({ visible: true })
    await expect(update).toBeVisible()
    await shot(page, '06-factory-updates')
    await update.click()
    await expect(page).toHaveURL(/\/estate\/\d+$/)

    // ── request collection: the one approved factory collects ──
    await page.getByRole('button', { name: 'Request collection' }).filter({ visible: true }).click()
    await expect(page.getByText(`Collected by ${factory.name}`).filter({ visible: true })).toBeVisible()
    await page.getByRole('button', { name: '+ Add record' }).filter({ visible: true }).click()
    await page.getByLabel('Plucker name').filter({ visible: true }).fill('Kamala')
    await page.getByLabel('Weight in kilograms').filter({ visible: true }).fill('42.5')
    await page.getByRole('button', { name: '+ Add', exact: true }).filter({ visible: true }).click()
    // the shot must show the request screen, not the record dialog closing
    await expect(page.getByLabel('Plucker name').filter({ visible: true })).toHaveCount(0)
    await expect(page.getByText(/42\.5 kg/).filter({ visible: true }).first()).toBeVisible()
    await shot(page, '07-request-collection')
    await page.getByRole('button', { name: 'Request pickup' }).filter({ visible: true }).click()
    await expect(page).toHaveURL(/\/estate\/\d+$/)
    const requests = page.getByLabel('Collection requests').filter({ visible: true })
    await expect(requests.getByText(factory.name, { exact: true })).toBeVisible()
    await expect(requests.getByText('Waiting', { exact: true })).toBeVisible()
    await expect(requests.getByText(/42\.5 kg/)).toBeVisible()
    await shot(page, '08-collection-requested')
    const stored = (await call<{ estateId: number; factoryId: number | null; teaWeightKg: string | null }[]>(owner, '/collection-request')).body
    expect(stored[0]).toMatchObject({ estateId: link.estateId, factoryId: factory.id, teaWeightKg: '42.50' })

    // ── no signal: the last known status stays, requests wait for the connection ──
    await page.route(`${API}/**`, (route) => route.abort('internetdisconnected'))
    // a cold start with no signal still opens the owner app, from the saved copy
    await page.reload()
    await expect(page).toHaveURL(/\/home$/, { timeout: 30_000 })
    await expect(page.getByText(/No connection\. Showing status from/).filter({ visible: true })).toBeVisible()
    await tab('Estates').click()
    await card.click()
    await expect(page.getByText(/No connection\. Showing status from/).filter({ visible: true })).toBeVisible()
    await expect(factories.getByText('Approved', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Request collection' }).filter({ visible: true })).toBeDisabled()
    await expect(page.getByText('Requesting collection needs a connection.').filter({ visible: true })).toBeVisible()
    await shot(page, '09-offline')
    // back online: Retry clears it
    await page.unroute(`${API}/**`)
    await page.getByRole('button', { name: 'Retry' }).filter({ visible: true }).click()
    await expect(page.getByText(/No connection\./).filter({ visible: true })).toHaveCount(0)

    // ── a rejection shows the reason and when the estate may ask again ──
    const hill = await call<{ id: number }>(owner, '/mobile/estates', {
      method: 'POST',
      body: JSON.stringify({ name: rejectedName, address: 'Ramboda Pass', areaAcres: 1 }),
    })
    expect(hill.status).toBe(201)
    const asked = await call<{ id: number }>(owner, `/mobile/estates/${hill.body.id}/memberships`, {
      method: 'POST',
      body: JSON.stringify({ factoryId: factory.id }),
    })
    expect(asked.status).toBe(201)
    const rejected = await call(officer, `/estate-memberships/${asked.body.id}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'Outside our collection area (e2e)' }),
    })
    expect(rejected.status).toBe(201)
    await page.goBack()
    await page.getByRole('button', { name: new RegExp(rejectedName) }).filter({ visible: true }).click()
    await expect(factories.getByText('Rejected', { exact: true })).toBeVisible()
    await expect(factories.getByText('Reason: Outside our collection area (e2e)')).toBeVisible()
    await expect(factories.getByText(/You can ask again on \d{1,2} \w{3} \d{4}\./)).toBeVisible()
    await shot(page, '10-estate-rejected')
    // and the directory says so instead of offering "Ask"
    await page.getByRole('button', { name: 'Request to join a factory' }).filter({ visible: true }).click()
    await page.getByLabel(`Factory ${factory.name}`).filter({ visible: true }).getByRole('button', { name: 'Request to join' }).click()
    await expect(page.getByText(/Ask again on \d{1,2} \w{3} \d{4}/).filter({ visible: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Ask', exact: true }).filter({ visible: true })).toBeDisabled()

    // ── sign out: back to login, and a cold start no longer opens the owner app ──
    await page.getByRole('button', { name: 'Close' }).filter({ visible: true }).click()
    await page.goBack() // directory → estate
    await page.goBack() // estate → estates
    await tab('Profile').click()
    await page.getByText('Sign out', { exact: true }).filter({ visible: true }).click()
    await expect(page).toHaveURL(/\/auth\/login/)
    await expect.poll(() => page.evaluate(() => localStorage.getItem('accessToken'))).toBeNull()
    await page.goto('/')
    await expect(page.getByRole('button', { name: /Next|Get Started/ }).filter({ visible: true })).toBeVisible({ timeout: 30_000 })
    await expect(page).not.toHaveURL(/\/home$/)
  })
})
