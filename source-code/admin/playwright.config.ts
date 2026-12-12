import { defineConfig, devices } from '@playwright/test'

/*
  Layout checks and screenshots (docs/specs/Page-Layout-Addendum.md). Runs the portal on its own
  port against a running backend + local DB:

    E2E_API_URL=http://localhost:3001 E2E_USER=0771234567 E2E_PASS=… npx playwright test

  The backend is not started here — it needs the database and its own .env. E2E_APP_DIR serves
  another checkout of the portal instead (e.g. a git worktree of an earlier commit, for
  before/after screenshots).

  E2E_MOBILE_WEB=1 also exports the owner app (source-code/mobile) for the web, pointed at the same
  API, serves it on E2E_MOBILE_PORT (8099) and adds the `mobile-web` project (e2e/owner-journey):

    E2E_MOBILE_WEB=1 E2E_API_URL=http://localhost:3099 E2E_USER=… E2E_PASS=… \
      npx playwright test --project=mobile-web
*/
const PORT = Number(process.env.E2E_PORT ?? 5199)
const API = process.env.E2E_API_URL ?? 'http://localhost:3001'
const MOBILE = process.env.E2E_MOBILE_WEB === '1'
const MOBILE_PORT = Number(process.env.E2E_MOBILE_PORT ?? 8099)

export default defineConfig({
  testDir: './e2e',
  outputDir: './e2e/.results',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: true,
  // One worker by default. Every test signs in as the same Administrator, and the API's rate
  // limits count per user (medium: 120 requests a minute). Two workers went over it, the user was
  // blocked for 60 s, and pages ended on the sign-in screen (issue #101). Pass --workers=N only
  // with one account per worker.
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    storageState: './e2e/.auth/state.json',
    ...devices['Desktop Chrome'],
    // the full Chromium build in new headless mode (no separate headless-shell download)
    channel: 'chromium',
  },
  projects: [
    { name: 'chromium', testIgnore: /owner-journey/ },
    ...(MOBILE
      ? [
          {
            name: 'mobile-web',
            testMatch: /owner-journey/,
            use: {
              baseURL: `http://localhost:${MOBILE_PORT}`,
              // the owner signs up in the app: no portal sign-in carried over
              storageState: { cookies: [], origins: [] },
              viewport: { width: 390, height: 844 },
              hasTouch: true,
            },
          },
        ]
      : []),
  ],
  webServer: [
    {
      command: `npx vite --port ${PORT} --strictPort`,
      cwd: process.env.E2E_APP_DIR ?? '.',
      url: `http://localhost:${PORT}`,
      env: { VITE_API_URL: API },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    ...(MOBILE
      ? [
          {
            // a production web build of the owner app, served with dynamic routes mapped
            command: `npx expo export --platform web --output-dir dist && node ../admin/e2e/serve-mobile.mjs dist ${MOBILE_PORT}`,
            cwd: '../mobile',
            url: `http://localhost:${MOBILE_PORT}`,
            env: { EXPO_PUBLIC_API_URL: API, CI: '1' },
            reuseExistingServer: false,
            timeout: 300_000,
          },
        ]
      : []),
  ],
})
