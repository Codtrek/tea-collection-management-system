import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { ApiError } from '@/lib/api'
import type { User } from '@/types'

/*
  The portal keeps no default permission list (#190): the signed-in user's map comes only from the
  server. So the shell must never show an empty menu or "no access" by mistake — while the session
  loads it shows a spinner, if the server can't be reached it says so, and a user whose map is
  missing or empty sees "Your permissions couldn't be loaded" instead of the app.
*/

interface FakeAuth {
  user: User | null
  loading: boolean
  busyUntil: Date | null
  loadFailed: boolean
}
let auth: FakeAuth

vi.mock('@/context/AuthContext', async () => {
  const real = await vi.importActual<typeof import('@/context/AuthContext')>('@/context/AuthContext')
  return {
    hasPermissionMap: real.hasPermissionMap,
    useAuth: () => ({ ...auth, retry: () => undefined, logout: () => undefined }),
  }
})
vi.mock('./Sidebar', () => ({ Sidebar: () => <nav>THE MENU</nav> }))
vi.mock('./Header', () => ({ Header: () => <header>HEADER</header> }))

const { AppShell } = await import('./AppShell')
const { hasPermissionMap, restoreFailure } = await vi.importActual<typeof import('@/context/AuthContext')>(
  '@/context/AuthContext',
)

const officer = (permissions?: User['permissions']): User =>
  ({ id: '2', name: 'S. Fernando', role: 'Officer', phone: '0771234568', factory: 'A', permissions }) as User

const render = () =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="/" element={<p>THE PAGE</p>} />
        </Route>
        <Route path="/login" element={<p>SIGN IN</p>} />
      </Routes>
    </MemoryRouter>,
  ).replace(/&#x27;/g, "'")

describe('AppShell without a portal default list', () => {
  beforeEach(() => {
    auth = { user: null, loading: false, busyUntil: null, loadFailed: false }
  })

  it('while the session loads: a spinner, no menu, no page, no sign-in', () => {
    auth.loading = true
    const html = render()
    expect(html).toContain('animate-spin')
    expect(html).not.toContain('THE MENU')
    expect(html).not.toContain('THE PAGE')
    expect(html).not.toContain('SIGN IN')
  })

  it('the server could not be reached: "Couldn\'t load your account" with Try again, not the sign-in page', () => {
    auth.loadFailed = true
    const html = render()
    expect(html).toContain("Couldn't load your account")
    expect(html).toContain('Try again')
    expect(html).toContain('Sign out')
    expect(html).not.toContain('SIGN IN')
    expect(html).not.toContain('THE MENU')
  })

  it.each([
    ['missing', undefined],
    ['empty', {} as User['permissions']],
  ])('a %s permission map: "Your permissions couldn\'t be loaded", never an empty menu', (_, permissions) => {
    auth.user = officer(permissions)
    const html = render()
    expect(html).toContain("Your permissions couldn't be loaded")
    expect(html).toContain('Try again')
    expect(html).not.toContain('THE MENU')
    expect(html).not.toContain('THE PAGE')
  })

  it('with the server map: the menu and the page', () => {
    auth.user = officer({ dashboard: 'view' } as User['permissions'])
    const html = render()
    expect(html).toContain('THE MENU')
    expect(html).toContain('THE PAGE')
  })

  it('no session at all: goes to sign-in (no menu, no page, no problem screen)', () => {
    // <Navigate> redirects in an effect, which a static render doesn't run: nothing of the app shows
    const html = render()
    expect(html).not.toContain('THE MENU')
    expect(html).not.toContain('THE PAGE')
    expect(html).not.toContain("couldn't be loaded")
    expect(html).not.toContain("Couldn't load")
  })
})

describe('restore helpers', () => {
  it('hasPermissionMap: only a non-empty map counts', () => {
    expect(hasPermissionMap(officer(undefined))).toBe(false)
    expect(hasPermissionMap(officer({} as User['permissions']))).toBe(false)
    expect(hasPermissionMap(officer({ dashboard: 'none' } as User['permissions']))).toBe(true)
  })

  it('restoreFailure: only a 401 ends the session; anything else keeps it', () => {
    expect(restoreFailure(new ApiError(401, 'Session ended'))).toBe('refused')
    expect(restoreFailure(new ApiError(503, 'down'))).toBe('unreachable')
    expect(restoreFailure(new TypeError('Failed to fetch'))).toBe('unreachable')
  })
})
