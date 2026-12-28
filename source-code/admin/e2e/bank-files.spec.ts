import { mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test, type Browser, type Page } from '@playwright/test'

/*
  Bank payment files (Bank-File-Addendum), from both list pages to a cancel by two people. Run it
  against a LOCAL THROWAWAY database (seed) with e2e/bank-files.setup.sql, which adds last month's
  payments with made-up bank details. It can run once per database: it sets the start month.
  SHOTS_DIR=<folder> also saves the screens and the downloaded files.
*/

const API = process.env.E2E_API_URL ?? 'http://localhost:3001'
const OFFICER = process.env.E2E_OFFICER ?? '0771234568'
const MANAGER = process.env.E2E_MANAGER ?? '0771234569'
const OUT = process.env.SHOTS_DIR

const NOTICE = 'Creating this file does not pay anyone or mark anything as paid.'
/** any made-up account number in full */
const FULL_ACCOUNT = /\b00\d{8}\b/

async function shot(page: Page, name: string) {
  expect(await page.locator('body').innerText()).not.toMatch(FULL_ACCOUNT)
  if (!OUT) return
  mkdirSync(OUT, { recursive: true })
  await page.waitForTimeout(400) // dialogs and toasts fade in
  await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true })
}

async function open(page: Page, url: string) {
  await page.goto(url)
  await page.locator('main h1, main [role=alert]').first().waitFor()
  await page.locator('main .animate-spin').first().waitFor({ state: 'detached', timeout: 30_000 }).catch(() => {})
}

/** A page signed in as someone else, next to the Administrator's. */
async function pageAs(browser: Browser, phone: string): Promise<Page> {
  const res = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone, password: process.env.E2E_PASS }),
  })
  expect(res.ok, `sign in ${phone}`).toBe(true)
  const { accessToken } = (await res.json()) as { accessToken: string }
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 1440, height: 900 } })
  await context.addInitScript((t) => localStorage.setItem('harboost.token', t), accessToken)
  return context.newPage()
}

/** 'Rs. 1,234.50' → 123450 */
const cents = (text: string) => Math.round(Number(text.replace(/Rs\.|,|\s/g, '')) * 100)
const total = async (page: Page) => cents(await page.getByTestId('file-total').innerText())
const dialog = (page: Page) => page.getByRole('dialog')

test.use({ viewport: { width: 1440, height: 900 } })

test.describe.serial('bank payment files', () => {
  let fileUrl = ''

  test('no file until the start month is set, and the page says why', async ({ page }) => {
    await open(page, '/bank-files/new')
    await expect(page.getByText('The start month isn’t set yet')).toBeVisible()
    await expect(page.getByText(/Administrator has to set the start month first/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Create bank file' })).toHaveCount(0)
    await shot(page, '01-start-month-not-set')

    await page.getByRole('link', { name: 'Set the start month' }).click()
    await page.getByRole('button', { name: 'Set the start month' }).click()
    const options = dialog(page).getByRole('combobox', { name: 'Start month' })
    // two months ago: may already be paid
    await options.selectOption({ index: 2 })
    await expect(dialog(page).getByRole('alert')).toContainText('may already be paid')
    await shot(page, '02-start-month-warning')
    await options.selectOption({ index: 1 }) // last month
    await expect(dialog(page).getByRole('alert')).toHaveCount(0)
    await dialog(page).getByRole('button', { name: 'Save' }).click()
    await expect(page.getByText(/^Start month: /)).toBeVisible()
  })

  test('moving the start month earlier needs a reason', async ({ page }) => {
    await open(page, '/bank-files')
    await page.getByRole('button', { name: 'Change' }).click()
    await dialog(page).getByRole('combobox', { name: 'Start month' }).selectOption({ index: 3 })
    await expect(dialog(page).getByRole('alert')).toContainText('may already be paid')
    await expect(dialog(page).getByRole('button', { name: 'Save' })).toBeDisabled()
    await shot(page, '03-start-month-earlier-needs-reason')
    await dialog(page).getByRole('button', { name: 'Cancel' }).click()
  })

  test('Payment Settlements → leave out, put back, create, download', async ({ page }) => {
    await open(page, '/estates/settlements')
    await shot(page, '04-settlements-button')
    await page.getByRole('button', { name: 'Generate Bank Payment File' }).click()
    await expect(page).toHaveURL(/\/bank-files\/new\?type=owners&month=\d{4}-\d{2}$/)
    await expect(page.getByRole('note')).toContainText(NOTICE)
    await expect(page.getByRole('heading', { name: 'Goes in the file (3)' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Left out (3)' })).toBeVisible()
    await expect(page.getByText('Paid in cash')).toBeVisible()
    await expect(page.getByText(/Missing .*account number/i)).toBeVisible()
    await shot(page, '05-create-owners')
    const before = await total(page)

    await page.getByRole('button', { name: /^Leave out/ }).first().click()
    await dialog(page).getByRole('combobox', { name: 'Reason' }).selectOption('Already paid another way')
    await shot(page, '06-leave-out')
    await dialog(page).getByRole('button', { name: 'Leave out' }).click()
    await expect(page.getByRole('heading', { name: 'Left out (4)' })).toBeVisible()
    expect(await total(page)).toBeLessThan(before)
    await page.reload() // saved, not only on this screen
    await expect(page.getByText('Already paid another way')).toBeVisible()
    await shot(page, '07-left-out-saved')

    await page.getByRole('button', { name: /^Put back/ }).click()
    await expect(page.getByRole('heading', { name: 'Goes in the file (3)' })).toBeVisible()
    expect(await total(page)).toBe(before)

    await page.getByRole('button', { name: 'Create bank file' }).click()
    await expect(dialog(page)).toContainText('Nobody is paid until your bank processes the file.')
    await shot(page, '08-create-confirm')
    await dialog(page).getByRole('button', { name: 'Create file' }).click()
    await expect(page).toHaveURL(/\/bank-files\/\d+$/)
    fileUrl = new URL(page.url()).pathname
    await expect(page.getByRole('heading', { name: /^BF-\d{5}$/ })).toBeVisible()
    await expect(page.getByRole('note')).toContainText(NOTICE)
    expect(await total(page)).toBe(before)

    for (const [button, ext] of [
      ['Download CSV', 'csv'],
      ['Download Excel', 'xlsx'],
    ] as const) {
      const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: button }).click()])
      expect(file.suggestedFilename()).toMatch(new RegExp(`^bank-payments-owners-\\d{4}-\\d{2}-BF-\\d{5}\\.${ext}$`))
      const saved = await file.path()
      if (ext === 'csv') {
        const rows = readFileSync(saved, 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/).slice(1).map((r) => r.split(','))
        expect(rows).toHaveLength(3)
        expect(rows.every((r) => FULL_ACCOUNT.test(r[3]))).toBe(true) // leading zeros kept
        expect(rows.reduce((sum, r) => sum + Math.round(Number(r[4]) * 100), 0)).toBe(before)
      }
      if (OUT) await file.saveAs(path.join(OUT, 'files', file.suggestedFilename()))
      await expect(page.getByRole('button', { name: button })).toBeEnabled()
    }
    await expect(page.getByText(/2 times, last by/)).toBeVisible()
    await shot(page, '09-file-page')
  })

  test('the same payments can’t go into a second file', async ({ page }) => {
    await open(page, '/bank-files/new')
    await expect(page.getByText(/Already in file BF-/).first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Create bank file' })).toBeDisabled()
    await shot(page, '10-already-in-a-file')
  })

  test('Payroll has its own button and its own file', async ({ page }) => {
    await open(page, '/employees/payroll')
    await page.getByRole('button', { name: 'Previous month' }).click()
    await expect(page.getByRole('button', { name: 'Bank File' })).toBeVisible()
    await shot(page, '11-payroll-button')
    await page.getByRole('button', { name: 'Bank File' }).click()
    await expect(page).toHaveURL(/type=staff&month=/)
    await expect(page.getByRole('heading', { name: 'Goes in the file (3)' })).toBeVisible()
    expect(await total(page)).toBe(3 * 5950025)
    // paid in cash then, by bank now: out for good, with no way to add it
    await expect(page.getByText('Payment method changed from cash to bank since it was processed')).toBeVisible()
    await expect(page.getByText('Payment method was not recorded')).toBeVisible()
    await expect(page.getByRole('button', { name: /by hand$/ })).toHaveCount(1)
    await shot(page, '12-create-staff')
  })

  test('a payslip with no recorded method is added by hand, with a reason, and taken back', async ({ page }) => {
    await open(page, '/employees/payroll')
    await page.getByRole('button', { name: 'Previous month' }).click()
    await expect(page.getByText(/payment method not recorded/)).toHaveCount(1)
    await page.getByRole('button', { name: 'Bank File' }).click()
    await page.getByRole('button', { name: /by hand$/ }).click()
    await expect(dialog(page).getByRole('alert')).toContainText('may already have been made')
    const add = dialog(page).getByRole('button', { name: 'Add by hand' })
    await expect(add).toBeDisabled()
    await dialog(page).getByRole('textbox', { name: /Reason/ }).fill('Checked the cash book: not paid yet')
    await shot(page, '30-add-by-hand')
    await add.click()
    await expect(page.getByRole('heading', { name: 'Goes in the file (4)' })).toBeVisible()
    await page.reload() // saved, not only on this screen
    await expect(page.getByText(/^Added by hand by .*Checked the cash book: not paid yet$/)).toBeVisible()
    expect(await total(page)).toBe(4 * 5950025)
    await shot(page, '31-added-by-hand')
    await page.getByRole('button', { name: /^Undo adding/ }).click()
    await expect(page.getByRole('heading', { name: 'Goes in the file (3)' })).toBeVisible()
    await expect(page.getByText('Payment method was not recorded')).toBeVisible()
  })

  test('cancelling takes two people', async ({ page, browser }) => {
    await open(page, fileUrl)
    await page.getByRole('button', { name: 'Ask to cancel' }).click()
    await expect(dialog(page)).toContainText('doesn’t stop a transfer already sent to the bank')
    await dialog(page).getByRole('textbox', { name: /Reason/ }).fill('One payment has the wrong amount')
    await shot(page, '13-ask-to-cancel')
    await dialog(page).getByRole('button', { name: 'Ask to cancel' }).click()
    await expect(page.getByText('You asked for this, so someone else has to confirm it.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Confirm the cancel' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Download/ })).toHaveCount(0)
    await shot(page, '14-waiting-administrator')

    const manager = await pageAs(browser, MANAGER)
    await open(manager, '/notifications')
    await manager.getByRole('button', { name: /^Cancel BF-/ }).click()
    await expect(manager).toHaveURL(new RegExp(`${fileUrl}$`))
    await manager.getByRole('button', { name: 'Confirm the cancel' }).waitFor()
    await shot(manager, '15-waiting-manager')
    await manager.getByRole('button', { name: 'Confirm the cancel' }).click()
    await shot(manager, '16-confirm-cancel')
    await dialog(manager).getByRole('button', { name: 'Cancel the file' }).click()
    await expect(manager.getByRole('heading', { name: 'This file is cancelled' })).toBeVisible()
    await shot(manager, '17-cancelled')

    // a Manager sees the list, but can't create
    await open(manager, '/bank-files')
    await expect(manager.getByRole('button', { name: /New bank file|Change/ })).toHaveCount(0)
    await shot(manager, '18-list-manager')
    await open(manager, '/bank-files/new')
    await expect(manager.getByRole('alert')).toContainText('You don’t have access to this page')
    await open(manager, '/estates/settlements')
    await expect(manager.getByRole('button', { name: 'Generate Bank Payment File' })).toHaveCount(0)
    await manager.context().close()

    // only now can its payments go into a new file
    await open(page, '/bank-files/new')
    await expect(page.getByRole('heading', { name: 'Goes in the file (3)' })).toBeVisible()
  })

  test('an Officer has no bank files at all', async ({ browser }) => {
    const officer = await pageAs(browser, OFFICER)
    await open(officer, '/estates/settlements')
    await expect(officer.getByRole('link', { name: 'Estate Owner Payments' })).toBeVisible()
    await expect(officer.getByRole('link', { name: 'Bank Payment Files' })).toHaveCount(0)
    await expect(officer.getByRole('button', { name: 'Generate Bank Payment File' })).toHaveCount(0)
    await open(officer, fileUrl)
    await expect(officer.getByRole('alert')).toContainText('You don’t have access to this page')
    await shot(officer, '19-officer-no-access')
    await officer.context().close()
  })

  for (const [name, width] of [
    ['phone', 390],
    ['tablet', 820],
  ] as const) {
    test(`fits a ${name}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 })
      for (const [i, url] of ['/bank-files', '/bank-files/new', fileUrl, '/estates/settlements', '/employees/payroll'].entries()) {
        await open(page, url)
        const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
        expect(over, `${url} scrolls sideways`).toBeLessThanOrEqual(0)
        if (i < 3) await shot(page, `2${i}-${name}-${['list', 'create', 'file'][i]}`)
      }
    })
  }
})
