import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactElement } from 'react'
import type { ModuleKey, PermissionLevel } from '@/types'
import { SystemSettingsPage } from './SystemSettingsPage'
import { AuditLogsPage } from './AuditLogsPage'

/*
  System Settings and Audit Logs read Administrator-only endpoints. A role without Administration
  must see the "no access" message and send no request at all (it used to get a 403 first): the
  query is never even created, because the guard decides before the page's content mounts.
*/

let levels: Partial<Record<ModuleKey, PermissionLevel>> = {}
const ORDER: PermissionLevel[] = ['none', 'view', 'edit', 'approve']

vi.mock('@/context/AuthContext', () => ({
  useAuth: () => ({
    can: (m: ModuleKey, level: PermissionLevel = 'view') =>
      ORDER.indexOf(levels[m] ?? 'none') >= ORDER.indexOf(level),
  }),
}))
vi.mock('@/components/ui/Toast', () => ({ useToast: () => ({ toast: vi.fn() }) }))
vi.mock('@/services/admin', () => ({
  getSettings: vi.fn(() => new Promise(() => undefined)),
  updateSettings: vi.fn(),
  getAuditLogs: vi.fn(() => new Promise(() => undefined)),
}))

const render = (page: ReactElement) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter>{page}</MemoryRouter>
    </QueryClientProvider>,
  ).replace(/&#x27;/g, "'")
  const queries = client
    .getQueryCache()
    .findAll()
    .map((q) => JSON.stringify(q.queryKey))
  return { html, queries }
}

describe.each([
  ['System Settings', <SystemSettingsPage />, '["admin","settings"]'],
  ['Audit Logs', <AuditLogsPage />, '["audit","logs"]'],
])('%s', (_, page, key) => {
  beforeEach(() => {
    levels = {}
  })

  it('without Administration: the "no access" message, and no query is created', () => {
    levels = { dashboard: 'view', payroll: 'approve' }
    const { html, queries } = render(page)
    expect(html).toContain('Administrator access required')
    expect(queries).toEqual([])
  })

  it('with Administration: the page asks for its data', () => {
    levels = { administration: 'view' }
    const { html, queries } = render(page)
    expect(html).not.toContain('Administrator access required')
    expect(queries).toContain(key)
  })
})
