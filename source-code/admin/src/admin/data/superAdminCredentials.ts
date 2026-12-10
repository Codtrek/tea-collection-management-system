import type { AdminPortalRole } from './types'

export interface SuperAdminUser {
  id: string
  email: string
  name: string
  role: AdminPortalRole
}

export interface SuperAdminCredential extends SuperAdminUser {
  password: string
}

export const SUPER_ADMIN_CREDENTIALS: readonly SuperAdminCredential[] = [
  {
    id: 'ADM-1001',
    email: 'admin@harboost.lk',
    name: 'Platform Owner',
    role: 'SUPER_ADMIN',
    password: 'Admin@Harboost2026',
  },
  {
    id: 'ADM-1002',
    email: 'ops@harboost.lk',
    name: 'Operations Admin',
    role: 'PLATFORM_ADMIN',
    password: 'Ops@Harboost2026',
  },
] as const

export function authenticateSuperAdmin(email: string, password: string): SuperAdminUser | null {
  const normalizedEmail = email.trim().toLowerCase()
  if (!normalizedEmail || !password) return null

  const match = SUPER_ADMIN_CREDENTIALS.find(
    (cred) => cred.email.toLowerCase() === normalizedEmail && cred.password === password,
  )

  if (!match) return null

  return {
    id: match.id,
    email: match.email,
    name: match.name,
    role: match.role,
  }
}
