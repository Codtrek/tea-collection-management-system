import { useEffect, useState } from 'react'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { Sidebar } from './Sidebar'
import { Header } from './Header'
import { hasPermissionMap, useAuth } from '@/context/AuthContext'
import { Button } from '@/components/ui/Button'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { NARROW_QUERY, readSidebarPref, sidebarCollapsed, sidebarKey, writeSidebarPref } from './sidebar-pref'

/* Authenticated layout: persistent sidebar + header + routed content.
   Redirects to /login when unauthenticated (auth guard). */
export function AppShell() {
  const { user, loading, busyUntil, loadFailed, retry, logout } = useAuth()
  // A new page starts at the top. Without this, a page rendered from the query cache opened at the
  // previous page's scroll position, with its title hidden under the sticky top bar.
  const { pathname } = useLocation()
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])
  // collapsed to icons by default below 1280px; the user's choice is remembered per user and mode
  const mode = useMediaQuery(NARROW_QUERY) ? 'narrow' : 'wide'
  const key = sidebarKey(user?.id ?? 'anonymous', mode)
  // choices made in this page view win over storage (which may be unavailable)
  const [chosen, setChosen] = useState<Record<string, boolean>>({})
  const collapsed = chosen[key] ?? sidebarCollapsed(readSidebarPref(key), mode)
  const toggle = () => {
    writeSidebarPref(key, !collapsed)
    setChosen((c) => ({ ...c, [key]: !collapsed }))
  }

  // Session hydration (token → /auth/me) is async; wait for it before deciding
  // to redirect, so a page reload on an authenticated route doesn't flash to /login.
  if (loading) {
    // the server answered 429: say so and wait, never fall through to /login (issue #101)
    if (busyUntil) return <ServerBusy until={busyUntil} />
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="size-6 animate-spin text-text-muted" aria-hidden />
      </div>
    )
  }

  // the server couldn't be reached (not a refused session): say so, keep the session, offer a retry
  if (!user && loadFailed) {
    return (
      <ShellProblem
        title="Couldn't load your account"
        body="The server didn't answer. You're still signed in."
        onRetry={retry}
        onSignOut={logout}
      />
    )
  }
  if (!user) return <Navigate to="/login" replace />
  // the server refuses every route but /auth/me and change-password until this is done
  if (user.mustChangePassword) return <Navigate to="/change-password" replace />
  // no permission map from the server: never show an empty menu or "no access" by mistake
  if (!hasPermissionMap(user)) {
    return (
      <ShellProblem
        title="Your permissions couldn't be loaded"
        body="Try again in a moment. If this keeps happening, ask your Factory Administrator."
        onRetry={retry}
        onSignOut={logout}
      />
    )
  }

  return (
    <div className="flex min-h-screen bg-background">
      <Sidebar collapsed={collapsed} onToggle={toggle} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Header />
        <main className="mx-auto w-full min-w-0 max-w-[var(--content-max)] flex-1 px-4 py-6 sm:px-6 lg:px-8 print:max-w-none print:p-0">
          <Outlet />
        </main>
      </div>
    </div>
  )
}

/** A full-page problem (account or permissions didn't load), with Try again and Sign out. */
function ShellProblem({ title, body, onRetry, onSignOut }: { title: string; body: string; onRetry: () => void; onSignOut: () => void }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div role="alert" className="flex max-w-sm flex-col items-center gap-3 rounded-[var(--radius-lg)] border border-border bg-surface px-6 py-8 text-center">
        <AlertTriangle className="size-6 text-warning-fg" aria-hidden />
        <p className="text-base font-semibold text-text-heading">{title}</p>
        <p className="text-[13px] text-text-muted">{body}</p>
        <div className="mt-1 flex gap-2">
          <Button size="sm" onClick={onRetry}>Try again</Button>
          <Button size="sm" variant="secondary" onClick={onSignOut}>Sign out</Button>
        </div>
      </div>
    </div>
  )
}

/** Shown while session restore waits out a 429; counts down to the next try. */
function ServerBusy({ until }: { until: Date }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  const seconds = Math.max(0, Math.ceil((until.getTime() - now) / 1000))
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div role="status" aria-live="polite" className="flex max-w-sm flex-col items-center gap-3 rounded-[var(--radius-lg)] border border-border bg-surface px-6 py-8 text-center">
        <Loader2 className="size-6 animate-spin text-text-muted" aria-hidden />
        <p className="text-base font-semibold text-text-heading">The server is busy, retrying…</p>
        <p className="text-[13px] text-text-muted tabular-nums">
          {seconds > 0 ? `Trying again in ${seconds} s.` : 'Trying again now.'} You're still signed in.
        </p>
      </div>
    </div>
  )
}
