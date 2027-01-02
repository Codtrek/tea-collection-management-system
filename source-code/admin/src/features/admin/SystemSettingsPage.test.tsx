import { describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { PLATFORM_MANAGED_NOTE, SystemSettingsPage } from './SystemSettingsPage'
import source from './SystemSettingsPage.tsx?raw'

/*
  F8b: the session & security settings are the platform's. The Administrator sees their values
  read-only with a short note; the page never sends them (the server refuses a save that does).
*/

vi.mock('./AdminGuard', () => ({ AdminGuard: ({ children }: { children: ReactNode }) => children }))
vi.mock('@/components/ui/Toast', () => ({ useToast: () => ({ toast: vi.fn() }) }))
vi.mock('@/services/admin', () => ({
  getSettings: vi.fn(() => new Promise(() => undefined)),
  updateSettings: vi.fn(),
}))

const render = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(['admin', 'settings'], {
    security: { portalIdleMinutes: 45, agentSessionDays: 21, tempPasswordHours: 48 },
    readOnlyKeys: ['security'],
    expenses: { editWindowDays: 7 },
    payroll: { standardHoursPerDay: 8, advanceMaxAmount: 20000, advanceMaxPctOfGross: 50 },
    estateAdvances: { maxAmount: 100000 },
  })
  return renderToStaticMarkup(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <SystemSettingsPage />
      </QueryClientProvider>
    </MemoryRouter>,
  )
}

describe('System Settings — platform-managed session & security (F8b)', () => {
  it('shows the values in use, read-only, with the platform note', () => {
    const html = render()
    expect(html).toContain('Session &amp; security')
    expect(html).toContain(PLATFORM_MANAGED_NOTE)
    expect(PLATFORM_MANAGED_NOTE).toMatch(/managed by the platform team/)
    for (const label of [
      'Sign out after inactivity (minutes)',
      'Agent app: stay signed in for (days)',
      'Temporary passwords expire after (hours)',
    ]) {
      expect(html).toContain(label)
    }
    expect(html).toMatch(/>45<\/dd>/)
    expect(html).toMatch(/>21<\/dd>/)
    expect(html).toMatch(/>48<\/dd>/)
  })

  it('has no input for them (the factory fields are still editable)', () => {
    const html = render()
    expect(html).not.toMatch(/<input[^>]*value="45"/)
    expect(html).not.toMatch(/<input[^>]*value="21"/)
    expect(html).toMatch(/<input[^>]*value="7"/)
  })

  it('never sends them on save', () => {
    const save = source.slice(source.indexOf('adminService.updateSettings('))
    const payload = save.slice(0, save.indexOf('onSuccess'))
    expect(payload).not.toMatch(/security/)
  })
})
