import { expect, test } from '@playwright/test'

/*
  A busy server (429) never sends a signed-in user to the sign-in page (issue #101): session
  restore shows "The server is busy, retrying…", waits for the Retry-After header, and carries on.
*/
test('a 429 on session restore shows "server busy" and recovers, never the sign-in page', async ({ page }) => {
  let calls = 0
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization,content-type',
    'Access-Control-Expose-Headers': 'Retry-After-medium',
  }
  await page.route('**/auth/me', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    calls++
    if (calls <= 2) {
      return route.fulfill({
        status: 429,
        headers: { ...cors, 'Content-Type': 'application/json', 'Retry-After-medium': '2' },
        body: JSON.stringify({ statusCode: 429, message: 'Try again shortly' }),
      })
    }
    return route.continue()
  })
  const visited: string[] = []
  page.on('framenavigated', (f) => {
    if (f === page.mainFrame()) visited.push(new URL(f.url()).pathname)
  })

  await page.goto('/dashboard')
  await expect(page.getByText('The server is busy, retrying…')).toBeVisible()
  await expect(page.getByText(/You're still signed in/)).toBeVisible()
  // after the server's 2 s twice, the real /auth/me answers and the dashboard opens
  await page.locator('main h1').first().waitFor({ timeout: 20_000 })
  expect(calls).toBeGreaterThanOrEqual(3)
  expect(visited).not.toContain('/login')
  await expect(page).toHaveURL(/\/dashboard$/)
})
