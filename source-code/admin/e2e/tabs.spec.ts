import { expect, test, type Locator, type Page } from '@playwright/test'

/*
  Tab rows (components/ui/Tabs). A row that doesn't fit scrolls sideways: it never widens the page,
  the side with hidden tabs fades and has an arrow, and every tab can be reached with the mouse and
  the keyboard. A row that fits has no arrow and no fade. Checked at 1366 and 1024px and at phone
  width (390px; the portal has no phone layout, so only the tab row is checked there).
*/
const TABBED_PAGES = [
  { name: 'employee-detail', path: '/employees/7' },
  { name: 'estate-detail', path: '/estates/EST-0003' },
  { name: 'route-detail', path: '/routes/1' },
  { name: 'fertilizer-batch', path: '/fertilizer/1' },
  { name: 'factory-setup', path: '/admin/factory-setup' },
  { name: 'users-roles', path: '/admin/users' },
  { name: 'permissions', path: '/admin/users?tab=permissions' },
  { name: 'collection-report', path: '/reports/collection' },
  { name: 'leaf-purchase-report', path: '/reports/leaf-purchases' },
  // the tab row shows only for a month with expenses; the seed's entries are dated July 2026, so the
  // month is fixed here (the page's default, last month, depends on today's date)
  { name: 'expense-report', path: '/reports/expenses?month=2026-07' },
  { name: 'performance', path: '/employees/performance' },
  { name: 'attendance', path: '/employees/attendance' },
  { name: 'holidays', path: '/holidays' },
  { name: 'employee-advances', path: '/employees/advances' },
  { name: 'fertilizer-requests', path: '/fertilizer/requests' },
  { name: 'estate-requests', path: '/estates/memberships' },
]
const WIDTHS = [1366, 1024, 390]

async function open(page: Page, path: string) {
  await page.goto(path)
  await page.locator('main h1').first().waitFor()
  await page.waitForLoadState('load')
  await page.locator('main .animate-spin').first().waitFor({ state: 'detached', timeout: 30_000 }).catch(() => {})
  await page.waitForTimeout(500)
}

type Box = { x: number; y: number; width: number; height: number }
const box = async (l: Locator): Promise<Box> => (await l.boundingBox())!

/** `inner` lies within `outer` horizontally (1px slack for sub-pixel layout). */
function within(inner: Box, outer: Box) {
  return inner.x >= outer.x - 1 && inner.x + inner.width <= outer.x + outer.width + 1
}

function overlaps(a: Box, b: Box) {
  return a.x < b.x + b.width && b.x < a.x + a.width
}

const overflows = (list: Locator) => list.evaluate((el) => el.scrollWidth > el.clientWidth + 2)
const arrow = (list: Locator, side: 'left' | 'right') => list.locator(`xpath=..`).locator(`[data-tabs-arrow="${side}"]`)

for (const p of TABBED_PAGES) {
  for (const width of WIDTHS) {
    test(`${p.name} @ ${width}px: every tab can be reached`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 })
      await open(page, p.path)

      const main = await box(page.locator('main'))
      const lists = page.locator('main [role="tablist"]:visible')
      expect(await lists.count(), 'a tab row on the page').toBeGreaterThan(0)

      for (let i = 0; i < (await lists.count()); i++) {
        const list = lists.nth(i)
        const tabs = list.getByRole('tab')
        const n = await tabs.count()
        const row = await box(list)
        expect(within(row, main), 'the tab row stays inside the page column').toBe(true)

        if (!(await overflows(list))) {
          // fits: exactly the plain row
          await expect(arrow(list, 'left')).toHaveCount(0)
          await expect(arrow(list, 'right')).toHaveCount(0)
          expect(await list.evaluate((el) => getComputedStyle(el).maskImage), 'no fade when it fits').toBe('none')
          continue
        }

        // the mouse: at the start only the right side has hidden tabs; its arrow reaches the end
        await expect(arrow(list, 'left')).toHaveCount(0)
        await expect(arrow(list, 'right')).toHaveCount(1)
        expect(await list.evaluate((el) => getComputedStyle(el).maskImage)).not.toBe('none')
        for (let guard = 0; guard < 30 && (await arrow(list, 'right').count()) > 0; guard++) {
          await arrow(list, 'right').click()
          await page.waitForTimeout(450)
        }
        await expect(arrow(list, 'right')).toHaveCount(0)
        await expect(arrow(list, 'left')).toHaveCount(1)
        const last = tabs.nth(n - 1)
        expect(within(await box(last), row), 'the last tab is in view').toBe(true)

        // the keyboard: Tab walks every tab; each focused tab is in view and clear of an arrow
        await tabs.first().focus()
        await page.waitForTimeout(200)
        for (let k = 0; k < n; k++) {
          if (k > 0) await page.keyboard.press('Tab')
          await page.waitForTimeout(150)
          await expect(tabs.nth(k)).toBeFocused()
          const t = await box(tabs.nth(k))
          expect(within(t, row), `tab ${k + 1} of ${n} in view when focused`).toBe(true)
          for (const side of ['left', 'right'] as const) {
            const a = arrow(list, side)
            if ((await a.count()) > 0) expect(overlaps(t, await box(a)), `tab ${k + 1} under the ${side} arrow`).toBe(false)
          }
        }
        // Home / End / arrows move focus between tabs
        await page.keyboard.press('Home')
        await expect(tabs.first()).toBeFocused()
        await page.keyboard.press('End')
        await expect(last).toBeFocused()
        await page.keyboard.press('ArrowRight')
        await expect(tabs.first()).toBeFocused()

        // clicking the last tab selects it (the page's main tab row)
        if (i === 0) {
          await last.click()
          await expect(last).toHaveAttribute('aria-selected', 'true')
        }
      }

      if (width >= 1024) {
        const { scroll, client } = await page.evaluate(() => ({
          scroll: document.documentElement.scrollWidth,
          client: document.documentElement.clientWidth,
        }))
        expect(scroll, 'the page scrolls sideways').toBeLessThanOrEqual(client)
      }
    })
  }
}

test('a tab opened by link is scrolled into view, without moving the page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await open(page, '/employees/7?tab=documents')
  const list = page.locator('main [role="tablist"]').first()
  const selected = list.locator('[role="tab"][aria-selected="true"]')
  await expect(selected).toHaveText('Documents')
  expect(within(await box(selected), await box(list))).toBe(true)
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
})
