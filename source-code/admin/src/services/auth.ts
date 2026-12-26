import { apiFetch } from '@/lib/api'
import type { User } from '@/types'

export interface LoginResponse {
  accessToken: string
  user: User
  mustChangePassword?: boolean
}

export function login(phone: string, password: string): Promise<LoginResponse> {
  return apiFetch<LoginResponse>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ phone, password }),
  })
}

export function me(): Promise<User> {
  return apiFetch<User>('/auth/me')
}

/** The idle-timeout heartbeat: sent only after real user input (lib/idle-session.ts). */
export function activity(): Promise<{ ok: true; idleMinutes: number }> {
  return apiFetch('/auth/activity', { method: 'POST' })
}

/**
 * The server's view of this session (never counts as activity). Asked before a tab signs itself
 * out for inactivity; a 401 here means the server has ended it.
 */
export function session(): Promise<{ lastActiveAt: string; idleMinutes: number; serverNow: string }> {
  return apiFetch('/auth/session')
}

/** Ends this session on the server (not only in the browser). */
export function logout(): Promise<{ ok: true }> {
  return apiFetch('/auth/logout', { method: 'POST' })
}

/** Also replaces a temporary password; returns a fresh token (every other session is signed out). */
export function changePassword(
  currentPassword: string,
  newPassword: string,
  confirmPassword: string,
): Promise<LoginResponse> {
  return apiFetch<LoginResponse>('/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
  })
}

/** Profile: save your own contact email (blank removes it). Returns the fresh profile. */
export function updateOwnEmail(email: string | null): Promise<User> {
  return apiFetch<User>('/auth/me', {
    method: 'PATCH',
    body: JSON.stringify({ email }),
  })
}
