import { adminApi } from './api-client'
import type { PlatformAdmin } from '../data/types'

interface PlatformAdminResponse {
  id: number
  name: string
  email: string | null
  phone: string
  nic: string | null
  status: 'ACTIVE' | 'SUSPENDED' | 'active' | 'suspended'
  must_change_password: boolean
  password_changed_at: string | null
  temp_password_expires_at: string | null
  temp_password_requested_at: string | null
  last_login_at: string | null
  created_at: string
  temporaryPassword?: string
}

export interface CreatePlatformAdminInput {
  name: string
  email: string
  phone: string
  nic: string | null
}

export interface IssuedTemporaryPassword {
  admin: PlatformAdmin
  temporaryPassword: string
}

function mapAdmin(value: PlatformAdminResponse): PlatformAdmin {
  return {
    id: String(value.id),
    name: value.name,
    email: value.email ?? '',
    phone: value.phone,
    nic: value.nic ?? '',
    role: 'PLATFORM_ADMIN',
    status: value.status.toLowerCase() as 'active' | 'suspended',
    createdAt: value.created_at,
    lastLoginAt: value.last_login_at ?? undefined,
    mustChangePassword: value.must_change_password,
  }
}

export async function listPlatformAdmins(): Promise<PlatformAdmin[]> {
  const rows = await adminApi<PlatformAdminResponse[]>('/admin/platform-admins')
  return rows.map(mapAdmin)
}

export async function createPlatformAdmin(
  input: CreatePlatformAdminInput,
): Promise<IssuedTemporaryPassword> {
  const response = await adminApi<PlatformAdminResponse & { temporaryPassword: string }>(
    '/admin/platform-admins',
    { method: 'POST', body: JSON.stringify(input) },
  )
  return {
    admin: mapAdmin(response),
    temporaryPassword: response.temporaryPassword,
  }
}

export async function resetPlatformAdminPassword(
  id: string,
): Promise<IssuedTemporaryPassword> {
  const response = await adminApi<PlatformAdminResponse & { temporaryPassword: string }>(
    `/admin/platform-admins/${encodeURIComponent(id)}/reset-password`,
    { method: 'POST', body: JSON.stringify({}) },
  )
  return {
    admin: mapAdmin(response),
    temporaryPassword: response.temporaryPassword,
  }
}

export async function setPlatformAdminStatus(
  id: string,
  status: 'ACTIVE' | 'SUSPENDED',
): Promise<PlatformAdmin> {
  const response = await adminApi<PlatformAdminResponse>(
    `/admin/platform-admins/${encodeURIComponent(id)}/status`,
    { method: 'PATCH', body: JSON.stringify({ status }) },
  )
  return mapAdmin(response)
}
