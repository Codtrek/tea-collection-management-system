import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'
import { authenticateSuperAdmin, type SuperAdminUser } from '../data/superAdminCredentials'

const SESSION_KEY = 'harboost_super_admin_session'

function readStoredSession(): SuperAdminUser | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'email' in parsed &&
      'name' in parsed &&
      'role' in parsed &&
      typeof parsed.email === 'string' &&
      typeof parsed.name === 'string' &&
      (parsed.role === 'SUPER_ADMIN' || parsed.role === 'PLATFORM_ADMIN')
    ) {
      return {
        id: 'id' in parsed && typeof parsed.id === 'string' ? parsed.id : 'ADM-1001',
        email: parsed.email,
        name: parsed.name,
        role: parsed.role,
      }
    }
    return null
  } catch {
    return null
  }
}

function writeStoredSession(user: SuperAdminUser | null): void {
  try {
    if (user) {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(user))
    } else {
      sessionStorage.removeItem(SESSION_KEY)
    }
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

interface AdminAuthContextValue {
  adminUser: SuperAdminUser | null
  isAuthenticated: boolean
  login: (email: string, password: string) => Promise<SuperAdminUser | null>
  logout: () => void
}

const AdminAuthContext = createContext<AdminAuthContextValue | null>(null)

export function AdminAuthProvider({ children }: { children: ReactNode }) {
  const [adminUser, setAdminUser] = useState<SuperAdminUser | null>(() => readStoredSession())

  const login = useCallback(async (email: string, password: string): Promise<SuperAdminUser | null> => {
    await new Promise((resolve) => setTimeout(resolve, 300))
    const user = authenticateSuperAdmin(email, password)
    if (user) {
      setAdminUser(user)
      writeStoredSession(user)
    }
    return user
  }, [])

  const logout = useCallback(() => {
    setAdminUser(null)
    writeStoredSession(null)
  }, [])

  const value = useMemo<AdminAuthContextValue>(
    () => ({
      adminUser,
      isAuthenticated: adminUser !== null,
      login,
      logout,
    }),
    [adminUser, login, logout],
  )

  return <AdminAuthContext.Provider value={value}>{children}</AdminAuthContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAdminAuth() {
  const ctx = useContext(AdminAuthContext)
  if (!ctx) throw new Error('useAdminAuth must be used inside <AdminAuthProvider>')
  return ctx
}
