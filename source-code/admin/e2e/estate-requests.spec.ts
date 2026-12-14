import { expect, test, type Page } from '@playwright/test'

/*
  Estate Requests (Multi-Factory-Addendum §4), against a running backend + a THROWAWAY copy of the
  dev database (it creates estates and decisions that can't be undone through the API):
  - an owner adds estates in the app and asks to join; the Officer sees "N estate requests
    waiting" on the dashboard, opens the queue, approves one (route, supplier number, payout) and
    rejects another with a reason, then allows it to ask again early;
  - the Manager can decide too; the Administrator only views (a separated duty);
  - the Factory Setup switch stops new requests and is put back;
  - decisions are in the audit log and link back to the request; the matrix shows the key.
*/

const API = process.env.E2E_API_URL ?? 'http://localhost:3001'
const PASS = process.env.E2E_PASS ?? 'Password123!'
const ADMIN = process.env.E2E_USER ?? '0771234567'
const OFFICER = process.env.E2E_OFFICER ?? '0771234568'
const MANAGER = process.env.E2E_MANAGER ?? '0771234569'
const OWNER = process.env.E2E_OWNER ?? '0788157139'

const pause = () => new Promise((r) => setTimeout(r, 700)) // under the per-user throttle

async function login(phone: string, path = '/auth/login'): Promise<string> {
  await pause()
  const res = await fetch(`${API}${path}`, {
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

interface Row {
  id: number
  estateName: string
  status: string
  supplierNo: string | null
}

async function openAs(page: Page, token: string, path: string) {
  await page.addInitScript((t) => localStorage.setItem('harboost.token', t), token)
  await page.goto(path)
  await ready(page)
}

async function ready(page: Page) {
  await page.locator('main h1').first().waitFor()
  await page.locator('main .animate-spin').first().waitFor({ state: 'detached', timeout: 30_000 }).catch(() => {})
}

const panel = (page: Page) => page.getByRole('complementary', { name: /join request/ })

test.use({ viewport: { width: 1440, height: 900 } })

test.describe.serial('estate requests', () => {
  const tag = Date.now().toString(36).slice(-5)
  const toApprove = `E2E Approve ${tag} Estate`
  const toReject = `E2E Reject ${tag} Estate`
  const forManager = `E2E Manager ${tag} Estate`
  let owner = ''
  let officer = ''
  let manager = ''
  let admin = ''
  let factoryId = 0
  const requestOf: Record<string, number> = {}
  const estateOf: Record<string, number> = {}

  /** The owner adds an estate in the app (no route) and asks this factory to take it. */
  async function ownerAsks(name: string) {
    const added = await call<{ id: number }>(owner, '/mobile/estates', {
      method: 'POST',
      body: JSON.stringify({ name, address: `${name}, Nuwara Eliya`, areaAcres: 1.5 }),
    })
    expect(added.status, 'owner adds an estate').toBe(201)
    return askAgain(added.body.id)
  }

  function askAgain(estateId: number) {
    return call<{ id: number; estateId: number; status: string; message?: string }>(owner, `/mobile/estates/${estateId}/memberships`, {
      method: 'POST',
      body: JSON.stringify({ factoryId }),
    })
  }

  test.beforeAll(async () => {
    owner = await login(OWNER, '/auth/mobile/login')
    officer = await login(OFFICER)
    manager = await login(MANAGER)
    admin = await login(ADMIN)
    const factories = await call<{ id: number; acceptingNewSuppliers: boolean }[]>(owner, '/mobile/factories')
    factoryId = factories.body.find((f) => f.acceptingNewSuppliers)?.id ?? 0
    expect(factoryId, 'a factory accepting new suppliers').toBeGreaterThan(0)
    for (const name of [toApprove, toReject, forManager]) {
      const asked = await ownerAsks(name)
      expect(asked.status, `${name} asks to join`).toBe(201)
      expect(asked.body.status).toBe('pending')
      requestOf[name] = asked.body.id
      estateOf[name] = asked.body.estateId
    }
  })

  test('Officer: the dashboard count equals the queue; approve with route, number and payout', async ({ page }) => {
    const pending = (await call<Row[]>(officer, '/estate-memberships')).body.filter((r) => r.status === 'pending')
    await openAs(page, officer, '/dashboard')
    const item = page.getByRole('link', { name: new RegExp(`^${pending.length} estate requests? waiting$`) })
    await expect(item).toBeVisible()
    await item.click()
    await ready(page)
    await expect(page).toHaveURL(/\/estates\/memberships/)
    await expect(page.getByRole('tab', { name: `Pending (${pending.length})` })).toHaveAttribute('aria-selected', 'true')

    // pending first, oldest first: this run's requests are the newest pending rows
    await page.getByRole('row', { name: new RegExp(toApprove) }).click()
    await expect(page).toHaveURL(new RegExp(`request=${requestOf[toApprove]}`))
    const p = panel(page)
    await expect(p.getByRole('heading', { name: toApprove })).toBeVisible()
    await expect(p.getByText('No location on file')).toBeVisible()
    await expect(p.getByText('Not on file')).toBeVisible()
    await expect(p.getByText('1.5 acres')).toBeVisible()

    const options = (await call<{ nextSupplierNo: string; routes: { id: number; name: string }[] }>(officer, '/estate-memberships/approval-options')).body
    await p.getByRole('button', { name: 'Approve' }).click()
    const modal = page.getByRole('dialog')
    await expect(modal.getByLabel('Supplier number')).toHaveValue(options.nextSupplierNo)
    // no bank details on file: cash is picked, and bank warns
    await expect(modal.getByLabel('Cash')).toBeChecked()
    await modal.getByLabel('Bank transfer').check()
    await expect(modal.getByText('No bank details on file')).toBeVisible()
    await modal.getByLabel('Cash').check()
    const confirm = modal.getByRole('button', { name: 'Approve supplier' })
    if (options.routes.length > 1) {
      await expect(confirm).toBeDisabled()
      await modal.getByLabel('Route').selectOption({ label: options.routes[0].name })
    }
    await confirm.click()
    await expect(page.getByText(`${toApprove} approved as supplier ${options.nextSupplierNo}`)).toBeVisible()

    // it leaves Pending and is listed as Approved with its number and route
    await expect(page.getByRole('tab', { name: `Pending (${pending.length - 1})` })).toBeVisible()
    await page.getByRole('tab', { name: /^Approved/ }).click()
    await expect(page.getByRole('row', { name: new RegExp(`${toApprove}.*Supplier ${options.nextSupplierNo}`) })).toBeVisible()
    // and it is now one of this factory's estates
    const estates = (await call<{ estateName: string; route: string }[]>(officer, '/estates')).body
    expect(estates.find((e) => e.estateName === toApprove)?.route).toBeTruthy()
  })

  test('Officer: reject needs a reason, shows the re-request date; allow early lets the owner ask now', async ({ page }) => {
    await openAs(page, officer, `/estates/memberships?request=${requestOf[toReject]}`)
    const p = panel(page)
    await p.getByRole('button', { name: 'Reject' }).click()
    const modal = page.getByRole('dialog')
    const confirm = modal.getByRole('button', { name: 'Reject request' })
    await expect(confirm).toBeDisabled()
    await expect(modal.getByText(/They can ask again on \d{2} \w{3} \d{4}/)).toBeVisible()
    await modal.getByLabel('Reason (required)').fill('   ')
    await expect(confirm).toBeDisabled()
    await modal.getByLabel('Reason (required)').fill('Outside the collection area for now (e2e)')
    await confirm.click()
    await expect(page.getByText(`${toReject} turned down`)).toBeVisible()
    await expect(p.getByText('Outside the collection area for now (e2e)')).toBeVisible()

    await page.getByRole('tab', { name: /^Rejected/ }).click()
    await page.getByRole('switch', { name: 'Still waiting only' }).click()
    await expect(page).toHaveURL(/waiting=1/)
    await expect(page.getByRole('row', { name: new RegExp(`${toReject}.*Can ask again \\d{2}`) })).toBeVisible()

    // the owner is refused until then, with the date
    const early = await askAgain(estateOf[toReject])
    expect(early.status).toBe(409)
    expect(early.body.message).toMatch(/ask again on/i)

    await p.getByRole('button', { name: 'Allow early re-request' }).click()
    const allow = page.getByRole('dialog')
    await expect(allow.getByRole('button', { name: 'Allow now' })).toBeDisabled()
    await allow.getByLabel('Reason (required)').fill('Route extended to their village (e2e)')
    await allow.getByRole('button', { name: 'Allow now' }).click()
    await expect(page.getByText(`${toReject} can ask again now`)).toBeVisible()
    await expect(p.getByText('Can ask again now')).toBeVisible()
    // gone from "still waiting", and the owner may ask again
    await expect(page.getByRole('row', { name: new RegExp(toReject) })).toHaveCount(0)
    const now = await askAgain(estateOf[toReject])
    expect(now.status).toBe(201)
    expect(now.body.status).toBe('pending')
  })

  test('Manager: can decide too', async ({ page }) => {
    await openAs(page, manager, `/estates/memberships?request=${requestOf[forManager]}`)
    const p = panel(page)
    await expect(p.getByRole('heading', { name: forManager })).toBeVisible()
    await expect(p.getByRole('button', { name: 'Approve' })).toBeVisible()
    await expect(p.getByRole('button', { name: 'Reject' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Estate Requests' })).toBeVisible()
  })

  test('Administrator: views only; the server refuses a decision', async ({ page }) => {
    await openAs(page, admin, `/estates/memberships?request=${requestOf[forManager]}`)
    const p = panel(page)
    await expect(p.getByRole('heading', { name: forManager })).toBeVisible()
    await expect(p.getByRole('button', { name: 'Approve' })).toHaveCount(0)
    await expect(p.getByRole('button', { name: 'Reject' })).toHaveCount(0)
    await expect(page.getByText('Officers and Managers decide them.')).toBeVisible()
    const refused = await call<{ message: string }>(admin, `/estate-memberships/${requestOf[forManager]}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'not mine to decide' }),
    })
    expect(refused.status).toBe(403)
  })

  test('Factory Setup: "Accepting new suppliers" off stops new requests; switched back on', async ({ page }) => {
    await openAs(page, admin, '/admin/factory-setup')
    const toggle = page.getByRole('switch', { name: 'Accepting new suppliers' })
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    try {
      await toggle.click()
      await expect(page.getByText('Stop accepting new suppliers?')).toBeVisible()
      await page.getByRole('button', { name: 'Stop accepting' }).click()
      await expect(page.getByText('New join requests are paused')).toBeVisible()
      await expect(toggle).toHaveAttribute('aria-checked', 'false')
      const refused = await ownerAsks(`E2E Closed ${tag} Estate`)
      expect(refused.status).toBe(409)
      expect(refused.body.message).toMatch(/isn't taking new suppliers right now/)
    } finally {
      // always put it back, whatever failed above
      await call(admin, '/admin/factory-profile/accepting', { method: 'PUT', body: JSON.stringify({ accepting: true }) })
    }
    await page.reload()
    await ready(page)
    await expect(page.getByRole('switch', { name: 'Accepting new suppliers' })).toHaveAttribute('aria-checked', 'true')
  })

  test('audit log: the decisions are recorded and link back to the request', async ({ page }) => {
    await openAs(page, admin, '/admin/audit-logs')
    await page.getByPlaceholder('Search action, record or details…').fill(toApprove)
    const row = page.getByRole('row', { name: new RegExp(`Approved ${toApprove} as a supplier`) })
    await expect(row).toBeVisible()
    await row.getByRole('link').first().click()
    await ready(page)
    await expect(page).toHaveURL(new RegExp(`/estates/memberships\\?request=${requestOf[toApprove]}`))
    await expect(panel(page).getByRole('heading', { name: toApprove })).toBeVisible()
  })

  test('permissions: the matrix lists the key under People; the Administrator is capped at View', async ({ page }) => {
    await openAs(page, admin, '/admin/users?tab=permissions')
    const row = page.getByRole('row', { name: /Estate membership requests/ })
    await expect(row).toBeVisible()
    // a separated duty: the Administrator's cell offers only None or View
    await expect(row.getByLabel('Administrator — Estate membership requests: only None or View')).toBeVisible()
    await expect(row.getByLabel('Officer — Estate membership requests')).toHaveValue('approve')
    await expect(row.getByLabel('Manager — Estate membership requests')).toHaveValue('approve')
  })
})
