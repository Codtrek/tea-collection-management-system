import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ApiError, getToken, PASSWORD_CHANGE_REQUIRED, setForbiddenHandler, setToken, setUnauthorizedHandler } from '@/lib/api'
import * as authService from '@/services/auth'
import { nextHydrationStep } from '@/lib/session-retry'
import { IdleWatcher } from '@/components/session/IdleWatcher'
import {
  clearLastActivity,
  idleMessage,
  readSignoutNotice,
  setSignoutReason,
  syncedLastActivity,
  writeLastActivity,
  writeSignoutNotice,
} from '@/lib/idle-session'
import type { ModuleKey, PermissionLevel, User } from '@/types'
import { meets } from './permissions'

interface AuthContextValue {
  user: User | null
  /** True until the initial session hydration (token → /auth/me) settles. */
  loading: boolean
  /** While the server answers 429 during hydration: when the next try happens (else null). */
  busyUntil: Date | null
  /**
   * The session restore gave up for a reason other than a refused session (server down after the
   * retries). The token is kept; the shell shows an error with Try again instead of the sign-in page.
   */
  loadFailed: boolean
  /** Restore the session again (/auth/me): after a failed restore, or when the permissions are missing. */
  retry: () => void
  login: (phone: string, password: string) => Promise<User>
  logout: () => void
  /** Adopt a fresh session (e.g. after a password change returns a new token). */
  setSession: (token: string, user: User) => void
  /** Set or clear (null) the current user's profile picture. Mock: persists a data URL to localStorage. */
  /** Permission check — reads the data-driven matrix, never hardcodes a role. */
  can: (module: ModuleKey, level?: PermissionLevel) => boolean
  level: (module: ModuleKey) => PermissionLevel
}

const AuthContext = createContext<AuthContextValue | null>(null)

/**
 * Session hydration survives a transient failure and only a real 401 ends the session.
 * A 429 ("busy") waits for the server's Retry-After and tries again for as long as it takes —
 * it never lands on the sign-in page (lib/session-retry.ts). Network errors and 5xx retry a few
 * times.
 */
async function meWithRetry(onBusy: (until: Date | null) => void, cancelled: () => boolean): Promise<User> {
  for (let transient = 0; ; ) {
    try {
      const u = await authService.me()
      onBusy(null)
      return u
    } catch (err) {
      const step = nextHydrationStep(err, transient)
      if (step.kind === 'give-up' || cancelled()) throw err
      if (step.kind === 'busy') onBusy(new Date(Date.now() + step.waitMs))
      else transient++
      await new Promise((r) => setTimeout(r, step.waitMs))
    }
  }
}

// The old Profile photo lived only in this browser (never on the server). It was removed;
// a copy left in localStorage is deleted the next time the user's session loads.
const oldPhotoKey = (userId: string) => `harboost.avatar.${userId}`

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(() => !!getToken())
  const [busyUntil, setBusyUntil] = useState<Date | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  // bumping it runs the session restore again (retry)
  const [attempt, setAttempt] = useState(0)

  const fromServer = useCallback((u: User): User => {
    localStorage.removeItem(oldPhotoKey(u.id))
    return u
  }, [])

  useEffect(() => {
    if (!getToken()) return
    let cancelled = false
    meWithRetry(
      (until) => {
        if (!cancelled) setBusyUntil(until)
      },
      () => cancelled,
    )
      .then((u) => {
        if (!cancelled) setUser(fromServer(u))
      })
      .catch((err: unknown) => {
        if (cancelled) return
        // only a refused session clears the token; a server that's down keeps it for the next try
        if (restoreFailure(err) === 'refused') setToken(null)
        else setLoadFailed(true)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [fromServer, attempt])

  const retry = useCallback(() => {
    if (!getToken()) return
    setLoadFailed(false)
    setLoading(true)
    setAttempt((n) => n + 1)
  }, [])

  /** Forget the session in this tab only. */
  const forget = useCallback(() => {
    setToken(null)
    clearLastActivity()
    setUser(null)
    setLoadFailed(false)
  }, [])

  /**
   * Ends the session in this browser — every tab (the server already refused it, or the user
   * signed out). The notice goes first, so the other tabs can say why when the token disappears.
   */
  const endLocal = useCallback(
    (reason: string | null = null) => {
      if (reason) setSignoutReason(reason)
      writeSignoutNotice(reason, Date.now())
      forget()
    },
    [forget],
  )

  /** The user signs out: the server ends the session too, then this browser forgets it. */
  const logout = useCallback(() => {
    // the request picks up the token before it is cleared below
    void authService.logout().catch(() => undefined)
    endLocal()
  }, [endLocal])

  useEffect(() => {
    // a refused session ends here; an idle, ended or expired one says why on the sign-in page
    setUnauthorizedHandler((code, message) => {
      const explained = code === 'SESSION_IDLE' || code === 'SESSION_ENDED' || code === 'TEMP_PASSWORD_EXPIRED'
      endLocal(explained ? message : null)
    })
  }, [endLocal])

  // another tab signed out (the shared token was removed): follow it, with its reason
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== 'harboost.token' || e.newValue !== null) return
      const reason = readSignoutNotice(Date.now())
      if (reason) setSignoutReason(reason)
      forget()
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [forget])

  /** POST /auth/activity — only ever called from real input (IdleWatcher). */
  const heartbeat = useCallback(async () => {
    const r = await authService.activity()
    writeLastActivity(Date.now())
    setUser((prev) => (prev && prev.idleMinutes !== r.idleMinutes ? { ...prev, idleMinutes: r.idleMinutes } : prev))
  }, [])

  /**
   * This tab's timer ran out. Ask the server first (GET /auth/session never counts as activity):
   * - alive (another tab's heartbeat, or this browser's clock is off) → take the server's time
   *   and stay signed in; resolves false;
   * - refused (401) → the 401 handler has already signed every tab out with the server's reason;
   * - no answer → sign out here with the idle message (the server will refuse it anyway).
   */
  const expireIdle = useCallback(async (): Promise<boolean> => {
    try {
      const s = await authService.session()
      writeLastActivity(syncedLastActivity(s.lastActiveAt, s.serverNow, Date.now()))
      setUser((prev) => (prev && prev.idleMinutes !== s.idleMinutes ? { ...prev, idleMinutes: s.idleMinutes } : prev))
      return false
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 401)) endLocal(idleMessage(user?.idleMinutes ?? 60))
      return true
    }
  }, [user?.idleMinutes, endLocal])

  /*
    Permissions are checked by the server on every request (Users-Roles-Addendum §6), so the
    server is always right; this keeps the UI in step. Re-read /auth/me when the window regains
    focus (at most every 30 s) and right after any 403 — a reduced permission or a temporary
    password then shows up without a sign-out. A 401 from /auth/me logs out as usual.
  */
  useEffect(() => {
    let last = 0
    const refresh = (force: boolean) => {
      if (!getToken()) return
      const now = Date.now()
      if (!force && now - last < 30_000) return
      last = now
      authService
        .me()
        .then((u) => setUser((prev) => (prev ? { ...fromServer(u) } : prev)))
        .catch(() => undefined)
    }
    const onFocus = () => refresh(false)
    window.addEventListener('focus', onFocus)
    setForbiddenHandler((code) => {
      if (code === PASSWORD_CHANGE_REQUIRED) {
        setUser((prev) => (prev ? { ...prev, mustChangePassword: true } : prev))
      }
      refresh(true)
    })
    return () => {
      window.removeEventListener('focus', onFocus)
      setForbiddenHandler(() => undefined)
    }
  }, [fromServer])

  const login = useCallback(
    async (phone: string, password: string) => {
      const { accessToken, user: loggedInUser, mustChangePassword } = await authService.login(phone, password)
      setToken(accessToken)
      // the server counts sign-in as activity; the idle clock starts now
      writeLastActivity(Date.now())
      const next = fromServer({ ...loggedInUser, mustChangePassword: loggedInUser.mustChangePassword ?? mustChangePassword })
      setUser(next)
      return next
    },
    [fromServer],
  )

  const setSession = useCallback(
    (token: string, u: User) => {
      setToken(token)
      setUser(fromServer(u))
    },
    [fromServer],
  )

  const level = useCallback(
    (module: ModuleKey): PermissionLevel => {
      if (!user) return 'none'
      // The server's map only (ADM-02). A missing key is None, exactly as the server reads a
      // missing role_permissions row; there is no second default list in the portal. A user with
      // no map at all never gets here with an empty menu: AppShell shows "permissions couldn't be
      // loaded" instead (hasPermissionMap).
      return user.permissions?.[module] ?? 'none'
    },
    [user],
  )

  const can = useCallback(
    (module: ModuleKey, required: PermissionLevel = 'view') => meets(level(module), required),
    [level],
  )

  const value = useMemo(
    () => ({ user, loading, busyUntil, loadFailed, retry, login, logout, setSession, can, level }),
    [user, loading, busyUntil, loadFailed, retry, login, logout, setSession, can, level],
  )
  return (
    <AuthContext.Provider value={value}>
      {children}
      {user && (
        <IdleWatcher
          idleMinutes={user.idleMinutes ?? 60}
          onHeartbeat={heartbeat}
          onExpire={expireIdle}
          onSignOut={logout}
        />
      )}
    </AuthContext.Provider>
  )
}

/**
 * Why a session restore gave up: `refused` (401: the session is over, go to sign-in) or
 * `unreachable` (anything else: keep the session and show "Couldn't load your account").
 */
// eslint-disable-next-line react-refresh/only-export-components
export function restoreFailure(err: unknown): 'refused' | 'unreachable' {
  return err instanceof ApiError && err.status === 401 ? 'refused' : 'unreachable'
}

/** True when the server sent this user's permission map (an empty or missing map means it didn't load). */
// eslint-disable-next-line react-refresh/only-export-components
export function hasPermissionMap(user: User): boolean {
  return !!user.permissions && Object.keys(user.permissions).length > 0
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
