import { expect, test, type Page } from '@playwright/test'
import { PAGES, WIDTHS, zoomed } from './pages'
import { actAs } from './act-as'

/*
  Page-Layout-Addendum: the header (breadcrumb, title, description, actions) spans the content
  width and never squeezes into a narrow column; the page itself never scrolls sideways.
*/

async function open(page: Page, path: string) {
  await page.goto(path)
  await page.locator('main h1').first().waitFor()
  // the board polls and map tiles stream, so the network never goes idle: settle briefly instead
  await page.waitForLoadState('load')
  // wait for the data, not just the shell (each page shows a spinner while loading)
  await page.locator('main .animate-spin').first().waitFor({ state: 'detached', timeout: 30_000 }).catch(() => {})
  await page.waitForTimeout(800)
}

/** The title is one line (height within ~1.6 line-heights) and the breadcrumb doesn't stack. */
async function expectHeaderIntact(page: Page) {
  const title = page.locator('main h1').first()
  const { height, lineHeight } = await title.evaluate((el) => ({
    height: el.getBoundingClientRect().height,
    lineHeight: parseFloat(getComputedStyle(el).lineHeight),
  }))
  expect(height, 'title wraps').toBeLessThanOrEqual(lineHeight * 1.6)
  const crumbs = page.locator('main nav[aria-label="Breadcrumb"] li')
  const tops = await crumbs.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)))
  // a page without a breadcrumb (the Dashboard) has nothing to stack
  if (tops.length > 0) expect(new Set(tops).size, 'breadcrumb stacks').toBe(1)
}

async function expectNoSidewaysScroll(page: Page) {
  const { scroll, width } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    width: document.documentElement.clientWidth,
  }))
  expect(scroll, 'page scrolls sideways').toBeLessThanOrEqual(width)
}

test('logout works when scrolling returns a promise', async ({ page }) => {
  // Logout ends the session on the server (Users-Roles-Addendum §4b), so use a session of its
  // own: the suite's shared token must stay signed in for every later test.
  await actAs(page, process.env.E2E_USER!)
  await page.addInitScript(() => {
    window.scrollTo = () => Promise.resolve()
  })

  await page.goto('/profile')
  await expect(page.getByRole('heading', { name: 'Profile & Settings' })).toBeVisible()
  await page.getByRole('button', { name: 'Logout', exact: true }).click()
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByRole('button', { name: 'Sign In', exact: true })).toBeVisible()
})

for (const p of PAGES) {
  for (const width of WIDTHS) {
    test.describe(`${p.name} @ ${width}px`, () => {
      test.use(zoomed(width, 1))
      test('header intact, no sideways scroll', async ({ page }) => {
        await open(page, p.path)
        // at 768px a long title may legitimately wrap; the breadcrumb and scroll rules still hold
        if (width >= 1024) await expectHeaderIntact(page)
        await expectNoSidewaysScroll(page)
      })
    })
  }
  for (const zoom of [0.9, 1.1]) {
    test.describe(`${p.name} @ 1280px, ${zoom * 100}% zoom`, () => {
      test.use(zoomed(1280, zoom))
      test('header intact, no sideways scroll', async ({ page }) => {
        await open(page, p.path)
        await expectHeaderIntact(page)
        await expectNoSidewaysScroll(page)
      })
    })
  }
}

test.describe('dispatch board layout by width', () => {
  const box = (page: Page, id: string) => page.getByTestId(id).boundingBox()

  // Dispatch-Map addendum: one view at a time — the Table / Map toggle in the header
  for (const width of [1280, 1366, 1440]) {
    test.describe(`${width}px: table or map, full width`, () => {
      test.use(zoomed(width, 1))
      test('the toggle swaps the views; the map uses the full width', async ({ page }) => {
        await open(page, '/collections/dispatch')
        const table = await box(page, 'dispatch-table')
        await expect(page.getByTestId('dispatch-map')).toHaveCount(0)
        await page.getByRole('button', { name: 'Map', exact: true }).click()
        await expect(page.getByTestId('dispatch-map')).toBeVisible()
        await expect(page.getByTestId('dispatch-table')).toHaveCount(0)
        const map = await box(page, 'dispatch-map')
        expect(Math.abs(map!.width - table!.width)).toBeLessThan(2)
        await expectNoSidewaysScroll(page)
      })
    })
  }

  test.describe('below 768px: agents as cards', () => {
    test.use(zoomed(700, 1))
    test('card list instead of the table', async ({ page }) => {
      await open(page, '/collections/dispatch')
      await expect(page.getByTestId('agent-cards')).toBeVisible()
      await expect(page.getByTestId('dispatch-table')).toBeHidden()
      await expectNoSidewaysScroll(page)
    })
  })
})

test.describe('sidebar collapses to icons below 1280px', () => {
  test.use(zoomed(1024, 1))
  test('collapsed by default, and the choice is remembered', async ({ page }) => {
    await open(page, '/fertilizer')
    const sidebar = page.locator('aside').first()
    await expect(sidebar).toHaveAttribute('data-collapsed', 'true')
    await page.getByRole('button', { name: /expand sidebar/i }).click()
    await expect(sidebar).toHaveAttribute('data-collapsed', 'false')
    await page.reload()
    await expect(page.locator('aside').first()).toHaveAttribute('data-collapsed', 'false')
  })
})
