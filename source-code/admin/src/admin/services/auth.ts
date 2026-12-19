import { adminApi } from './api-client'
import type { AdminPortalRole } from '../data/types'

export interface AdminAuthUser {
  id: number
  name: string
  email: string
  phone: string
  nic: string | null
  role: AdminPortalRole
  status: 'ACTIVE'
}

export type AdminLoginResponse =
  | {
      mustChangePassword: true
      reason: 'INITIAL_OR_RESET' | 'PASSWORD_EXPIRED'
    }
  | {
      mustChangePassword: false
      user: AdminAuthUser
      passwordExpiresAt?: string | null
    }

export interface AdminSessionResponse {
  mustChangePassword: false
  user: AdminAuthUser
  passwordExpiresAt: string | null
}

export function login(email: string, password: string): Promise<AdminLoginResponse> {
  return adminApi<AdminLoginResponse>('/admin/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  })
}

export function me(): Promise<AdminSessionResponse> {
  return adminApi<AdminSessionResponse>('/admin/auth/me')
}

export function logout(): Promise<{ ok: true }> {
  return adminApi<{ ok: true }>('/admin/auth/logout', { method: 'POST' })
}

export function changePassword(
  currentPassword: string,
  newPassword: string,
): Promise<AdminSessionResponse> {
  return adminApi<AdminSessionResponse>('/admin/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword }),
  })
}
