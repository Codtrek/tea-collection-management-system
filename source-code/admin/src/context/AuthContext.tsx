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
import { DEFAULT_PERMISSIONS, meets } from './permissions'

interface AuthContextValue {
  user: User | null
  /** True until the initial session hydration (token → /auth/me) settles. */
  loading: boolean
  /** While the server answers 429 during hydration: when the next try happens (else null). */
  busyUntil: Date | null
  login: (phone: string, password: string) => Promise<User>
  logout: () => void
  /** Adopt a fresh session (e.g. after a password change returns a new token). */
  setSession: (token: string, user: User) => void
  /** Set or clear (null) the current user's profile picture. Mock: persists a data URL to localStorage. */
  updateAvatar: (dataUrl: string | null) => void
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

// Avatars aren't stored by the backend yet; bridge via localStorage keyed by user id
// until the profile endpoint lands and this becomes a Cloudinary URL from the API.
const avatarKey = (userId: string) => `harboost.avatar.${userId}`

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(() => !!getToken())
  const [busyUntil, setBusyUntil] = useState<Date | null>(null)

  const withAvatar = useCallback((u: User): User => {
    const avatarUrl = localStorage.getItem(avatarKey(u.id)) ?? undefined
    return { ...u, avatarUrl }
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
        if (!cancelled) setUser(withAvatar(u))
      })
      .catch((err: unknown) => {
        // only a refused session clears the token; a server that's down keeps it for the next try
        if (!cancelled && err instanceof ApiError && err.status === 401) setToken(null)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [withAvatar])

  /** Forget the session in this tab only. */
  const forget = useCallback(() => {
    setToken(null)
    clearLastActivity()
    setUser(null)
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
        .then((u) => setUser((prev) => (prev ? { ...withAvatar(u) } : prev)))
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
  }, [withAvatar])

  const login = useCallback(
    async (phone: string, password: string) => {
      const { accessToken, user: loggedInUser, mustChangePassword } = await authService.login(phone, password)
      setToken(accessToken)
      // the server counts sign-in as activity; the idle clock starts now
      writeLastActivity(Date.now())
      const next = withAvatar({ ...loggedInUser, mustChangePassword: loggedInUser.mustChangePassword ?? mustChangePassword })
      setUser(next)
      return next
    },
    [withAvatar],
  )

  const setSession = useCallback(
    (token: string, u: User) => {
      setToken(token)
      setUser(withAvatar(u))
    },
    [withAvatar],
  )

  const updateAvatar = useCallback((dataUrl: string | null) => {
    setUser((prev) => {
      if (!prev) return prev
      if (dataUrl) localStorage.setItem(avatarKey(prev.id), dataUrl)
      else localStorage.removeItem(avatarKey(prev.id))
      return { ...prev, avatarUrl: dataUrl ?? undefined }
    })
  }, [])

  const level = useCallback(
    (module: ModuleKey): PermissionLevel => {
      if (!user) return 'none'
      // Server-driven (ADM-02) wins; DEFAULT_PERMISSIONS is the fallback when the
      // backend didn't supply a map (older token, unseeded role_permissions).
      return user.permissions?.[module] ?? DEFAULT_PERMISSIONS[user.role][module] ?? 'none'
    },
    [user],
  )

  const can = useCallback(
    (module: ModuleKey, required: PermissionLevel = 'view') => meets(level(module), required),
    [level],
  )

  const value = useMemo(
    () => ({ user, loading, busyUntil, login, logout, setSession, updateAvatar, can, level }),
    [user, loading, busyUntil, login, logout, setSession, updateAvatar, can, level],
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

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
