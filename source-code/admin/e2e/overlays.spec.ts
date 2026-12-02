import { expect, test, type Locator, type Page } from '@playwright/test'

/*
  Every dialog and overlay is the top-most thing where it sits, and fits on the screen (issue: the
  Mark absent and Route schedule modals drew under the Leaflet map; Route schedule was cut off at
  the top). Checked over the dispatch MAP, at the widths the portal supports and on a phone, and
  over Role Permissions' sticky header and save bar.
*/

async function ready(page: Page) {
  await page.locator('main h1').first().waitFor()
  await page.locator('main .animate-spin').first().waitFor({ state: 'detached', timeout: 30_000 }).catch(() => {})
}

/** On top at its centre (document.elementFromPoint) and fully inside the viewport (±1px rounding). */
async function expectOnTopAndInView(page: Page, el: Locator, what: string) {
  await expect(el, what).toBeVisible()
  const box = (await el.boundingBox())!
  const vp = page.viewportSize()!
  expect(box.x, `${what}: left edge`).toBeGreaterThanOrEqual(-1)
  expect(box.y, `${what}: top edge`).toBeGreaterThanOrEqual(-1)
  expect(box.x + box.width, `${what}: right edge`).toBeLessThanOrEqual(vp.width + 1)
  expect(box.y + box.height, `${what}: bottom edge`).toBeLessThanOrEqual(vp.height + 1)
  const onTop = await el.evaluate((node) => {
    const r = node.getBoundingClientRect()
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return hit !== null && node.contains(hit)
  })
  expect(onTop, `${what} is the top element at its centre`).toBe(true)
}

const SIZES = [
  { name: '1280', width: 1280, height: 800 },
  { name: '1366', width: 1366, height: 768 },
  { name: '1440', width: 1440, height: 900 },
  { name: 'phone', width: 390, height: 844 },
]

for (const size of SIZES) {
  test(`dispatch map view: every modal is on top and fits (${size.name})`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height })
    // pick an agent in the table, then switch to the map: the panel stays open over it
    await page.goto('/collections/dispatch')
    await ready(page)
    if (size.width >= 768) await page.getByTestId('dispatch-table').locator('tbody tr').first().click()
    else await page.getByTestId('agent-cards').locator('li button').first().click()
    const mapButton = page.getByRole('button', { name: 'Map', exact: true })
    await mapButton.evaluate((n) => window.scrollBy(0, n.getBoundingClientRect().top - 160))
    await mapButton.click()
    await expect(page.locator('.leaflet-container')).toBeVisible()

    const panel = page.getByRole('complementary', { name: /— today$/ })
    // the panel is page content (not a dialog) from 768px: bring it into view, then check it
    await panel.scrollIntoViewIfNeeded()
    await expectOnTopAndInView(page, panel, 'agent details panel')

    const dialog = page.getByRole('dialog')
    // on a phone the details sheet covers the lower half: scroll a page button into the strip
    // above it, as a person would (Playwright's own scrolling parks it at the bottom edge)
    const reach = (button: Locator) =>
      button.evaluate((n) => window.scrollBy(0, n.getBoundingClientRect().top - 160))
    const open = async (button: Locator, what: string, onPage = true) => {
      if (onPage) await reach(button)
      await button.click()
      await expectOnTopAndInView(page, dialog, what)
      // the title and the buttons are inside the visible dialog
      await expect(dialog.getByRole('heading').first()).toBeInViewport()
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
    }

    await open(page.getByRole('button', { name: 'Route schedules' }), 'Route schedule modal')
    await open(page.getByRole('button', { name: 'Reassign Route' }).first(), 'Reassign route modal')
    await open(panel.getByRole('button', { name: /Mark absent|Find cover/ }).first(), 'Mark absent / find cover modal', false)
  })
}

test('Role Permissions: the review modal sits above the sticky header and save bar', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/admin/users?tab=permissions')
  await expect(page.getByTestId('permission-matrix')).toBeVisible({ timeout: 30_000 })
  const cell = page.locator('select[data-cell="Officer:dispatch"]')
  const was = await cell.inputValue()
  await cell.selectOption(was === 'view' ? 'edit' : 'view')
  await page.getByRole('button', { name: 'Review changes' }).click()
  await expectOnTopAndInView(page, page.getByRole('dialog'), 'review modal')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Discard' }).click()
  await expect(cell).toHaveValue(was)
})

test('a searchable list opened in a dialog renders inside that dialog, on top and on screen', async ({ page }) => {
  // inside: an aria-modal dialog limits screen readers to its own tree, so a list portalled to the
  // page body would be unreachable for them
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/admin/users')
  await page.getByRole('button', { name: 'Add user' }).click()
  const dialog = page.getByRole('dialog', { name: 'Add user' })
  await dialog.getByRole('combobox', { name: 'Employee', exact: true }).click()
  const list = dialog.getByRole('listbox')
  await expectOnTopAndInView(page, list, 'employee list')
  await expectOnTopAndInView(page, list.getByRole('option').first(), 'first employee')
  await page.keyboard.press('Escape')
})
