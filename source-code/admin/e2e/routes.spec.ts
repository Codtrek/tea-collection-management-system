import { mkdirSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'

/*
  Collection routes (Routes-Addendum): one journey through the editor against a throwaway copy of
  the seeded database. It changes routes, so never point it at a database you want to keep.

  Needs: nothing collected today on routes 1, 2 and 4 (so changes apply at once), Green Valley,
  Mount Rest and Hilltop estates on other routes, and D. Silva holding a Saturday route.
  SHOTS_DIR=<folder> also saves screenshots of each screen.
*/

const SHOTS = process.env.SHOTS_DIR
async function shot(page: Page, name: string) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true })
}

async function ready(page: Page) {
  await page.locator('main h1').first().waitFor()
  await page.locator('main .animate-spin').first().waitFor({ state: 'detached', timeout: 30_000 }).catch(() => {})
}

/** Pick an estate on another route through the search box and confirm the move with a reason. */
async function moveHere(page: Page, estate: string, from: string, reason: string, check?: (dialog: ReturnType<Page['getByRole']>) => Promise<void>) {
  await page.getByLabel('Find an estate').fill(estate)
  const row = page.getByRole('list', { name: 'Matching estates' }).getByRole('listitem').filter({ hasText: estate })
  await expect(row).toContainText(`on ${from}`)
  await row.getByRole('button', { name: 'Move here' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText(`Currently on ${from}. Move it here?`)
  await expect(dialog).toContainText(`is on ${from} now`)
  await expect(dialog).toContainText('The owner’s next collection day becomes')
  const confirm = dialog.getByRole('button', { name: /^Move to / })
  await expect(confirm).toBeDisabled() // no reason yet
  if (check) await check(dialog)
  await dialog.getByLabel('Reason for the move').fill(reason)
  await expect(confirm).toBeEnabled()
  await confirm.click()
  await expect(dialog).toBeHidden()
  await page.getByLabel('Find an estate').fill('')
}

test('create a route, add and reorder estates, assign an agent, and archiving it is blocked', async ({ page }) => {
  test.setTimeout(120_000)
  const name = `E2E Hill Side ${Date.now().toString().slice(-5)}`

  // 1. create: details first; the route is saved and the wizard moves to Estates
  await page.goto('/routes')
  await ready(page)
  await page.getByRole('link', { name: 'New route' }).first().click()
  await ready(page)
  await page.getByLabel('Route name').fill(name)
  await page.getByRole('button', { name: 'Tuesday' }).click()
  await page.getByRole('button', { name: 'Saturday' }).click()
  await expect(page.getByRole('button', { name: 'Saturday' })).toHaveAttribute('aria-pressed', 'true')
  await shot(page, '01-new-route-details')
  await page.getByRole('button', { name: 'Save and continue' }).click()
  await expect(page).toHaveURL(/\/routes\/\d+\/edit\?step=estates/)
  const routeId = Number(/\/routes\/(\d+)\//.exec(page.url())![1])
  await ready(page)

  // the new route has no estates yet: the list says so
  await page.goto('/routes')
  await ready(page)
  const listRow = page.getByRole('row').filter({ hasText: name })
  await expect(listRow).toContainText('No estates yet')
  await shot(page, '02-routes-list-no-estates-yet')

  // opening its edit goes straight to Estates
  await page.goto(`/routes/${routeId}/edit`)
  await ready(page)
  await expect(page.getByText('Stops in visiting order')).toBeVisible()
  await expect(page.locator('.leaflet-container')).toBeVisible()
  await expect(page.getByText('Lines show stop order, not roads')).toBeVisible()

  // 2. add three estates, each moved from another route with the confirmation
  await moveHere(page, 'Green Valley Estate', 'Route 3', 'Closer to the new route', async (dialog) => {
    // the preview lists the fertilizer that would follow the estate
    await expect(dialog).toContainText('Fertilizer deliveries that move')
    await expect(dialog).toContainText('FR-2026-0001')
    await shot(page, '04-move-confirmation')
  })
  await moveHere(page, 'Mount Rest Estate', 'Route 2', 'Re-zoned')
  await moveHere(page, 'Hilltop Estate', 'Route 5', 'Re-zoned')
  const stops = page.getByRole('list', { name: 'Stops in visiting order' }).getByRole('listitem')
  await expect(stops).toHaveCount(3)
  await expect(stops.nth(2)).toContainText('Hilltop Estate')

  // 3. reorder: a button, then the keyboard on the drag handle
  await page.getByRole('button', { name: 'Move Hilltop Estate up' }).click()
  await expect(stops.nth(1)).toContainText('Hilltop Estate')
  await expect(page.getByRole('status').filter({ hasText: 'moved to stop' })).toHaveText('Hilltop Estate moved to stop 2 of 3.')
  await page.getByRole('button', { name: /^Stop 2, Hilltop Estate/ }).press('ArrowUp')
  await expect(stops.nth(0)).toContainText('Hilltop Estate')
  await expect(stops.nth(1)).toContainText('Green Valley Estate')
  await page.waitForTimeout(1500) // map tiles
  await shot(page, '03-estates-step-map')

  // 4. agent: a clash shows before saving, then a free agent
  await page.getByRole('button', { name: 'Next' }).click()
  const picker = page.getByRole('combobox', { name: 'Primary agent' })
  await picker.click()
  await picker.fill('D. Silva')
  await page.getByRole('option', { name: /D\. Silva/ }).click()
  await expect(page.getByRole('alert')).toContainText('D. Silva already runs Route 7 (demo) (R7) on Saturday')
  await expect(page.getByRole('button', { name: 'Next' })).toBeDisabled()
  await shot(page, '05-agent-step-clash')
  await picker.click()
  await picker.fill('K. Weerasinghe')
  await page.getByRole('option', { name: /K\. Weerasinghe/ }).click()
  await expect(page.getByRole('alert')).toBeHidden()
  await page.getByRole('button', { name: 'Next' }).click()

  // review, then save
  await expect(page.getByText('Moved here from Route 3: Green Valley Estate. Reason: Closer to the new route')).toBeVisible()
  // all three are new to this route, so the review lists them in their new order
  const order = page.getByRole('list').filter({ hasText: 'Hilltop Estate' }).last().getByRole('listitem')
  await expect(order).toHaveText(['Hilltop Estate', 'Green Valley Estate', 'Mount Rest Estate'])
  await expect(page.getByText(/K\. Weerasinghe/)).toBeVisible()
  await shot(page, '06-review')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page).toHaveURL(new RegExp(`/routes/${routeId}$`))
  await ready(page)
  await expect(page.getByText('Route saved.')).toBeVisible()
  await expect(page.getByText('K. Weerasinghe').first()).toBeVisible()
  await shot(page, '07-detail-overview')

  // the stops were saved in the new order
  await page.getByRole('tab', { name: /Estates/ }).click()
  const rows = page.getByRole('row')
  await expect(rows.nth(1)).toContainText('Hilltop Estate')
  await expect(rows.nth(2)).toContainText('Green Valley Estate')
  await expect(rows.nth(3)).toContainText('Mount Rest Estate')

  await page.getByRole('tab', { name: 'Map' }).click()
  await expect(page.locator('.leaflet-container')).toBeVisible()
  await page.waitForTimeout(1500)
  await shot(page, '08-detail-map')
  await page.getByRole('tab', { name: 'Agent history' }).click()
  await expect(page.getByRole('row').filter({ hasText: 'K. Weerasinghe' })).toContainText('Primary')
  await shot(page, '09-detail-agent-history')
  await page.getByRole('tab', { name: 'Changes' }).click()
  await expect(page.getByRole('row').filter({ hasText: 'Created route' })).toBeVisible()
  await expect(page.getByRole('row').filter({ hasText: 'Moved estate to another route' }).first()).toBeVisible()
  await shot(page, '10-detail-changes')

  // 6. archiving a route that still has estates is refused, and the modal lists why
  await page.getByRole('button', { name: 'Archive' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Reason').fill('Testing the blockers')
  await dialog.getByRole('button', { name: 'Archive route' }).click()
  await expect(dialog.getByRole('alert')).toContainText('3 estates are still on this route. Move them to another route first.')
  await expect(dialog.getByRole('button', { name: 'Archive route' })).toBeDisabled()
  await shot(page, '11-archive-blockers')
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(page.getByRole('heading', { name })).toBeVisible()
})

test('a view-only user sees routes but no way to change them', async ({ page }) => {
  // the Officer has routes = View by default
  const { actAs } = await import('./act-as')
  await actAs(page, '0771234568')
  await page.goto('/routes')
  await ready(page)
  await expect(page.getByRole('heading', { name: 'Routes' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'New route' })).toHaveCount(0)
  await page.getByRole('row').nth(1).click()
  await ready(page)
  await expect(page.getByRole('link', { name: 'Edit route' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Archive' })).toHaveCount(0)
  await page.goto('/routes/new')
  await expect(page.getByText("Your role doesn't have access to Collection routes")).toBeVisible()
})
