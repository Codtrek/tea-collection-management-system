import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { AdminApiError } from '../services/api-client'
import * as authService from '../services/auth'
import type { AdminAuthUser } from '../services/auth'

export interface SuperAdminUser {
  id: string
  email: string
  name: string
  role: 'SUPER_ADMIN' | 'PLATFORM_ADMIN'
}

function mapUser(user: AdminAuthUser): SuperAdminUser {
  return {
    id: String(user.id),
    email: user.email,
    name: user.name,
    role: user.role,
  }
}

interface AdminAuthContextValue {
  adminUser: SuperAdminUser | null
  isAuthenticated: boolean
  isLoading: boolean
  mustChangePassword: boolean
  login: (email: string, password: string) => Promise<boolean>
  completePasswordChange: (user: AdminAuthUser) => void
  logout: () => Promise<void>
}

const AdminAuthContext = createContext<AdminAuthContextValue | null>(null)

export function AdminAuthProvider({ children }: { children: ReactNode }) {
  const [adminUser, setAdminUser] = useState<SuperAdminUser | null>(null)
  const [mustChangePassword, setMustChangePassword] = useState(false)
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    let active = true
    authService
      .me()
      .then(({ user }) => {
        if (!active) return
        setAdminUser(mapUser(user))
        setMustChangePassword(false)
      })
      .catch((error: unknown) => {
        if (!active) return
        if (
          error instanceof AdminApiError &&
          error.status === 403 &&
          error.code === 'PASSWORD_CHANGE_REQUIRED'
        ) {
          setAdminUser(null)
          setMustChangePassword(true)
        } else {
          setAdminUser(null)
          setMustChangePassword(false)
        }
      })
      .finally(() => {
        if (active) setIsLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  const login = useCallback(async (email: string, password: string) => {
    const result = await authService.login(email, password)
    if (result.mustChangePassword) {
      setAdminUser(null)
      setMustChangePassword(true)
      return true
    }

    setAdminUser(mapUser(result.user))
    setMustChangePassword(false)
    return false
  }, [])

  const completePasswordChange = useCallback((user: AdminAuthUser) => {
    setAdminUser(mapUser(user))
    setMustChangePassword(false)
  }, [])

  const logout = useCallback(async () => {
    let failure: unknown
    try {
      await authService.logout()
    } catch (error) {
      failure = error
    } finally {
      setAdminUser(null)
      setMustChangePassword(false)
    }
    if (failure) throw failure
  }, [])

  const value = useMemo<AdminAuthContextValue>(
    () => ({
      adminUser,
      isAuthenticated: adminUser !== null || mustChangePassword,
      isLoading,
      mustChangePassword,
      login,
      completePasswordChange,
      logout,
    }),
    [adminUser, isLoading, mustChangePassword, login, completePasswordChange, logout],
  )

  return <AdminAuthContext.Provider value={value}>{children}</AdminAuthContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAdminAuth() {
  const ctx = useContext(AdminAuthContext)
  if (!ctx) throw new Error('useAdminAuth must be used inside <AdminAuthProvider>')
  return ctx
}
