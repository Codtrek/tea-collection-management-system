import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { Role } from '@/types'
import { PermissionMatrixTab } from './PermissionMatrixTab'
import * as adminService from '@/services/admin'

/*
  #190: the Restore defaults button is for Administrators only (the server refuses everyone
  else too). Rendered statically with the matrix already loaded; the restore flow itself is
  covered by restoreDraft's tests, the service call below, and the backend e2e.
*/

let role: Role = 'Administrator'
vi.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ user: { role } }),
}))
vi.mock('@/components/ui/Toast', () => ({ useToast: () => ({ toast: vi.fn() }) }))
vi.mock('@/services/admin', () => ({
  getPermissionMatrix: vi.fn(() => new Promise(() => undefined)),
  getPermissionDefaults: vi.fn(),
  updatePermissions: vi.fn(),
}))

const matrix = {
  Administrator: { dashboard: 'approve', administration: 'approve' },
  Officer: { dashboard: 'view' },
  Manager: { dashboard: 'view', administration: 'view' },
}

const render = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(['admin', 'permissions'], matrix)
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <PermissionMatrixTab />
    </QueryClientProvider>,
  )
}

describe('PermissionMatrixTab — Restore defaults (#190)', () => {
  beforeEach(() => {
    role = 'Administrator'
  })

  it('an Administrator sees Restore defaults beside the matrix', () => {
    const html = render()
    expect(html).toContain('data-testid="permission-matrix"')
    expect(html).toContain('Restore defaults')
  })

  it.each<Role>(['Manager', 'Officer'])('a %s with view on Administration does not see it', (r) => {
    role = r
    const html = render()
    expect(html).toContain('data-testid="permission-matrix"')
    expect(html).not.toContain('Restore defaults')
  })

  it('nothing is fetched or saved just by opening the tab', () => {
    render()
    expect(adminService.getPermissionDefaults).not.toHaveBeenCalled()
    expect(adminService.updatePermissions).not.toHaveBeenCalled()
  })
})
