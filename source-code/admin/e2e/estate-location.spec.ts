import { mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'

/*
  An estate's map pin: set on the estate form (paste in either format, click, drag, clear), checked
  again by the server, and shown on the Routes map. Run it against a throwaway database (seed +
  seed:demo): it changes EST-0003's pin.
  SHOTS_DIR=<folder> also saves screenshots of each screen.
*/

const API = process.env.E2E_API_URL ?? 'http://localhost:3001'
const MANAGER = process.env.E2E_MANAGER ?? '0771234569'
const ESTATE = 'EST-0003'
const DMS = `6°52'34.9"N 79°54'07.2"E`

const SHOTS = process.env.SHOTS_DIR
async function shot(page: Page, name: string) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  // let the map tiles finish (they fade in) so the picture shows the map
  await page
    .waitForFunction(() => document.querySelectorAll('.leaflet-tile:not(.leaflet-tile-loaded)').length === 0, null, { timeout: 10_000 })
    .catch(() => {})
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true })
}

async function ready(page: Page) {
  await page.locator('main h1').first().waitFor()
  await page.locator('main .animate-spin').first().waitFor({ state: 'detached', timeout: 30_000 }).catch(() => {})
}

/** The Administrator's token the suite signed in with (global-setup). */
function adminToken(): string {
  const state = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '.auth/state.json'), 'utf8')) as {
    origins: { localStorage: { name: string; value: string }[] }[]
  }
  return state.origins[0].localStorage.find((e) => e.name === 'harboost.token')!.value
}

// sign-in is limited to 5 a minute per IP across the whole suite: sign each user in once
const tokens = new Map<string, string>()
async function login(phone: string): Promise<string> {
  const cached = tokens.get(phone)
  if (cached) return cached
  const res = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone, password: process.env.E2E_PASS }),
  })
  expect(res.ok, `sign-in as ${phone}`).toBe(true)
  const token = ((await res.json()) as { accessToken: string }).accessToken
  tokens.set(phone, token)
  return token
}

interface Estate {
  id: string
  estateName: string
  ownerName: string
  nic: string
  contact: string
  email?: string
  location: string
  address: string
  route: string
  routeId: number | null
  lat: number | null
  lng: number | null
  selfDelivery: boolean
  paymentMethod: 'bank' | 'cash'
  bank: { bank: string; branch: string; account: string }
}

async function api(token: string, method: string, url: string, body?: unknown) {
  return fetch(`${API}${url}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

async function getEstate(token: string): Promise<Estate> {
  const res = await api(token, 'GET', `/estates/${ESTATE}`)
  expect(res.status).toBe(200)
  return (await res.json()) as Estate
}

/** The PUT body the edit form sends, with the pin replaced. */
function editBody(e: Estate, pin: Record<string, unknown>) {
  return {
    ownerName: e.ownerName,
    nic: e.nic,
    contact: e.contact,
    email: e.email,
    estateName: e.estateName,
    address: e.address,
    location: e.location,
    selfDelivery: e.selfDelivery,
    paymentMethod: e.paymentMethod,
    bank: e.bank.bank,
    branch: e.bank.branch,
    account: e.bank.account,
    ...pin,
  }
}

/** The estate map opens on the factory: give the factory a location (Factory Setup) when the seed has none. */
async function ensureFactoryPoint(token: string) {
  const p = (await (await api(token, 'GET', '/admin/factory-profile')).json()) as {
    name: string
    registrationNo: string
    address: string
    contact: string
    email: string
    lat: number | null
    bank: { bank: string; branch: string; accountName: string }
  }
  if (p.lat !== null) return
  const res = await api(token, 'PUT', '/admin/factory-profile', {
    name: p.name,
    registrationNo: p.registrationNo,
    address: p.address,
    contact: p.contact,
    email: p.email,
    bank: p.bank.bank,
    branch: p.bank.branch,
    accountName: p.bank.accountName,
    lat: 6.9497,
    lng: 80.7891,
  })
  expect(res.status).toBe(200)
}

const pinText = (page: Page) => page.getByText(/^(Pin: |No pin set)/)
const paste = (page: Page) => page.getByLabel('Paste coordinates')

test.describe.configure({ mode: 'serial' })

// put EST-0003's pin back as the seed had it, for the specs that run after this one
let seeded: { lat: number | null; lng: number | null }
test.beforeAll(async () => {
  const e = await getEstate(adminToken())
  seeded = { lat: e.lat, lng: e.lng }
})
test.afterAll(async () => {
  const token = adminToken()
  const res = await api(token, 'PUT', `/estates/${ESTATE}`, editBody(await getEstate(token), seeded))
  expect(res.status).toBe(200)
})

test('set, move and clear an estate pin on its form; bad input is refused', async ({ page }) => {
  test.setTimeout(120_000)
  const token = adminToken()
  await ensureFactoryPoint(token)
  const start = await getEstate(token)

  await page.goto(`/estates/${ESTATE}/edit`)
  await ready(page)
  // the address field no longer claims to hold GPS, and the route line says where to change it
  await expect(page.getByLabel('Estate address', { exact: true })).toBeVisible()
  await expect(page.getByText('Estate address / GPS')).toHaveCount(0)
  await expect(page.getByText('System-assigned')).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Routes page' })).toHaveAttribute('href', `/routes/${start.routeId}`)
  await expect(page.locator('.leaflet-container')).toBeVisible()

  // clear the seeded pin and save: both coordinates become empty
  if (start.lat !== null) {
    await page.getByRole('button', { name: 'Clear location' }).click()
  }
  await expect(pinText(page)).toHaveText('No pin set. The map is centred on the factory.')
  await expect(page.getByRole('button', { name: 'Clear location' })).toBeDisabled()
  await shot(page, '01-edit-no-pin')
  await page.getByRole('button', { name: 'Save Changes' }).click()
  await expect(page).toHaveURL(new RegExp(`/estates/${ESTATE}$`))
  expect(await getEstate(token)).toMatchObject({ lat: null, lng: null })

  // bad input: unreadable, swapped, outside Sri Lanka, each with its own message
  await page.goto(`/estates/${ESTATE}/edit`)
  await ready(page)
  await paste(page).fill('Kandapola Road, Nuwara Eliya')
  await page.getByRole('button', { name: 'Use', exact: true }).click()
  await expect(page.getByText(`Couldn't read that. Paste it as 6.8764, 79.9020 or ${DMS}.`)).toBeVisible()
  await shot(page, '02-error-unreadable')
  await paste(page).fill('79.9020, 6.8764')
  await page.getByRole('button', { name: 'Use', exact: true }).click()
  await expect(page.getByText('That point is outside Sri Lanka. It looks like latitude and longitude are swapped.')).toBeVisible()
  await shot(page, '03-error-swapped')
  await paste(page).fill('13.0827, 80.2707')
  await page.getByRole('button', { name: 'Use', exact: true }).click()
  await expect(page.getByText('That point is outside Sri Lanka.', { exact: true })).toBeVisible()
  await expect(pinText(page)).toContainText('No pin set')

  // degrees-minutes-seconds with Enter: sets the pin and does not submit the form
  await paste(page).fill(DMS)
  await paste(page).press('Enter')
  await expect(pinText(page)).toHaveText('Pin: 6.876361, 79.902000')
  await expect(page).toHaveURL(new RegExp(`/estates/${ESTATE}/edit$`))
  await expect(page.locator(`.leaflet-marker-icon[title="The estate's pin (drag to move)"]`)).toBeVisible()
  await shot(page, '04-pin-from-dms')

  // decimal with the Use button
  await paste(page).fill('6.8764, 79.9020')
  await page.getByRole('button', { name: 'Use', exact: true }).click()
  await expect(pinText(page)).toHaveText('Pin: 6.876400, 79.902000')

  // drag the pin: the coordinates follow it
  const marker = page.locator(`.leaflet-marker-icon[title="The estate's pin (drag to move)"]`)
  const box = (await marker.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2 + 40, { steps: 10 })
  await page.mouse.up()
  await expect(pinText(page)).not.toHaveText('Pin: 6.876400, 79.902000')
  const dragged = (await pinText(page).textContent())!.replace('Pin: ', '')
  const [dLat, dLng] = dragged.split(', ').map(Number)
  expect(dLat).toBeLessThan(6.8764)
  expect(dLng).toBeGreaterThan(79.902)
  await shot(page, '05-pin-dragged')

  await page.getByRole('button', { name: 'Save Changes' }).click()
  await expect(page).toHaveURL(new RegExp(`/estates/${ESTATE}$`))
  const saved = await getEstate(token)
  expect(saved.lat).toBeCloseTo(dLat, 6)
  expect(saved.lng).toBeCloseTo(dLng, 6)

  // the audit entry records the pin change
  const audit = (await (await api(token, 'GET', `/audit?search=${ESTATE}`)).json()) as { action: string; details?: string }[]
  expect(audit[0]).toMatchObject({ action: 'Updated estate details', details: `Map location: — → ${dragged}` })

  // click the map to place a pin after clearing
  await page.goto(`/estates/${ESTATE}/edit`)
  await ready(page)
  await page.getByRole('button', { name: 'Clear location' }).click()
  await page.locator('.leaflet-container').click({ position: { x: 120, y: 90 } })
  await expect(pinText(page)).toHaveText(/^Pin: \d+\.\d{6}, \d+\.\d{6}$/)
})

test('the server checks the pin too: both or neither, inside Sri Lanka; a Manager may not edit', async () => {
  const token = adminToken()
  const e = await getEstate(token)
  const refused = async (pin: Record<string, unknown>, message: RegExp) => {
    const res = await api(token, 'PUT', `/estates/${ESTATE}`, editBody(e, pin))
    expect(res.status).toBe(400)
    // a service refusal is one message; a DTO check lists them
    const { message: m } = (await res.json()) as { message: string | string[] }
    expect([m].flat().join(' ')).toMatch(message)
  }
  await refused({ lat: 13.0827, lng: 80.2707 }, /^That point is outside Sri Lanka/)
  await refused({ lat: 79.902, lng: 6.876361 }, /It looks like latitude and longitude are swapped\.$/)
  await refused({ lat: 6.9, lng: null }, /^Enter both latitude and longitude/)
  await refused({ lat: 'six', lng: 80 }, /Latitude must be a number/)
  // the refusals changed nothing
  expect(await getEstate(token)).toMatchObject({ lat: e.lat, lng: e.lng })

  // leaving both out keeps the saved pin (other callers that don't know about pins)
  const kept = await api(token, 'PUT', `/estates/${ESTATE}`, editBody(e, {}))
  expect(kept.status).toBe(200)
  expect(await getEstate(token)).toMatchObject({ lat: e.lat, lng: e.lng })

  // the Manager can view estates but not edit them: 403, and nothing changes
  const manager = await login(MANAGER)
  expect((await api(manager, 'GET', `/estates/${ESTATE}`)).status).toBe(200)
  const res = await api(manager, 'PUT', `/estates/${ESTATE}`, editBody(e, { lat: 7.29, lng: 80.63 }))
  expect(res.status).toBe(403)
  expect(await getEstate(token)).toMatchObject({ lat: e.lat, lng: e.lng })
})

test('Routes: "No location" opens the estate form in a new tab; the saved pin shows on the map and the draft is kept', async ({ page }) => {
  test.setTimeout(120_000)
  const token = adminToken()
  const e = await getEstate(token)
  expect(e.routeId).not.toBeNull()
  // start with no pin
  expect((await api(token, 'PUT', `/estates/${ESTATE}`, editBody(e, { lat: null, lng: null }))).status).toBe(200)

  await page.goto(`/routes/${e.routeId}/edit?step=estates`)
  await ready(page)
  const stops = page.getByRole('list', { name: 'Stops in visiting order' })
  const handles = stops.getByRole('button', { name: /^Stop \d+, / })
  const order = async () => (await handles.evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')!.split('.')[0].replace(/^Stop \d+, /, ''))))
  const link = stops.getByRole('link', { name: `No location: set the map location of ${e.estateName} (opens in a new tab)` })
  await expect(link).toHaveAttribute('href', `/estates/${ESTATE}/edit`)
  await expect(link).toHaveAttribute('target', '_blank')
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer')

  // an unsaved change: move the first stop down
  const before = await order()
  await stops.getByRole('button', { name: `Move ${before[0]} down` }).click()
  const draft = await order()
  expect(draft.slice(0, 2)).toEqual([before[1], before[0]])
  await shot(page, '06-routes-no-location-link')

  // set the pin in the new tab
  const [tab] = await Promise.all([page.context().waitForEvent('page'), link.click()])
  await ready(tab)
  await expect(tab).toHaveURL(new RegExp(`/estates/${ESTATE}/edit$`))
  // a point near the route's other stops, so the map stays on the district
  await tab.getByLabel('Paste coordinates').fill(`6°58'16.3"N 80°45'55.8"E`)
  await tab.getByRole('button', { name: 'Use', exact: true }).click()
  await tab.getByRole('button', { name: 'Save Changes' }).click()
  await expect(tab).toHaveURL(new RegExp(`/estates/${ESTATE}$`))
  await tab.close()

  // back on the editor: the map reloads on focus, the pin appears, the draft order is unchanged
  await page.bringToFront()
  // what the browser fires on switching back to a tab (it bubbles to window, where TanStack Query listens)
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange', { bubbles: true })))
  await expect(link).toHaveCount(0)
  expect(await order()).toEqual(draft)
  const n = draft.indexOf(e.estateName) + 1
  await expect(page.locator(`.leaflet-marker-icon[title="Stop ${n}, ${e.estateName}"]`)).toBeVisible()
  await shot(page, '07-routes-pin-on-map')

  // the route page lists it with a pin (the draft above is left unsaved)
  await page.goto(`/routes/${e.routeId}?tab=estates`)
  await ready(page)
  await expect(page.getByRole('row').filter({ hasText: e.estateName })).toContainText('Yes')
})

test('without estate edit permission, "No location" is plain text on Routes', async ({ page }) => {
  const token = adminToken()
  const e = await getEstate(token)
  expect((await api(token, 'PUT', `/estates/${ESTATE}`, editBody(e, { lat: null, lng: null }))).status).toBe(200)
  const manager = await login(MANAGER)
  await page.addInitScript((t) => localStorage.setItem('harboost.token', t), manager)
  await page.goto(`/routes/${e.routeId}?tab=estates`)
  await ready(page)
  const row = page.getByRole('row').filter({ hasText: e.estateName })
  await expect(row).toContainText('No location')
  await expect(row.getByRole('link', { name: /No location/ })).toHaveCount(0)
  await shot(page, '08-routes-manager-plain-text')
})

test('registering an estate: the same map section, a pin in the review, and true route text', async ({ page }) => {
  await page.goto('/estates/new')
  await ready(page)
  await page.getByLabel('Owner full name').fill('E2E Pin Owner')
  await page.getByLabel('NIC number').fill('199012345678')
  await page.getByLabel('Contact number').fill(`077${Date.now().toString().slice(-7)}`)
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByText('Map location (optional)')).toBeVisible()
  await expect(page.getByLabel('Estate address', { exact: true })).toBeVisible()
  await expect(page.getByText('A route is assigned when the estate is registered. You can change it later on the')).toBeVisible()
  await expect(page.getByText('based on estate location')).toHaveCount(0)
  await page.getByLabel('Estate name').fill('E2E Pin Estate')
  await page.getByLabel('Location (town)').fill('Nuwara Eliya')
  await page.getByLabel('Estate address', { exact: true }).fill('Kandapola Road')
  await paste(page).fill('6.9712, 80.7655')
  await page.getByRole('button', { name: 'Use', exact: true }).click()
  await expect(pinText(page)).toHaveText('Pin: 6.971200, 80.765500')
  await shot(page, '09-register-map-section')
  // the review lists the pin (nothing is registered here)
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByLabel('Paid by').selectOption('cash')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByText('Map location')).toBeVisible()
  await expect(page.getByText('6.971200, 80.765500')).toBeVisible()
})
