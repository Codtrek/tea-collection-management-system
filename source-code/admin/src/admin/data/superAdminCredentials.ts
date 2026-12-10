export type AdminRole = 'SUPER_ADMIN'

export interface SuperAdminUser {
  email: string
  name: string
  role: AdminRole
}

export interface SuperAdminCredential extends SuperAdminUser {
  password: string
}

export const SUPER_ADMIN_CREDENTIALS: readonly SuperAdminCredential[] = [
  {
    email: 'admin@harboost.lk',
    name: 'Platform Admin',
    role: 'SUPER_ADMIN',
    password: 'Admin@Harboost2026',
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
    email: match.email,
    name: match.name,
    role: match.role,
  }
}
