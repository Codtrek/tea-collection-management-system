import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getPermissionDefaults, updatePermissions } from './admin'

const apiFetch = vi.fn<(...args: unknown[]) => Promise<unknown>>(() => Promise.resolve({}))
vi.mock('@/lib/api', () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }))

const sent = () => JSON.parse((apiFetch.mock.calls.at(-1)?.[1] as { body: string }).body) as Record<string, unknown>

describe('permission matrix requests (#190)', () => {
  beforeEach(() => apiFetch.mockClear())

  it('reads the defaults from the server', async () => {
    await getPermissionDefaults()
    expect(apiFetch).toHaveBeenCalledWith('/admin/permissions/defaults')
  })

  it('a normal save sends no restore flag', async () => {
    await updatePermissions([{ role: 'Officer', module: 'routes', level: 'view' }], 'why')
    expect(sent()).toEqual({ entries: [{ role: 'Officer', module: 'routes', level: 'view' }], reason: 'why' })
  })

  it('Restore defaults sends restoredDefaults: true with every change', async () => {
    const entries = [
      { role: 'Administrator' as const, module: 'dashboard' as const, level: 'approve' as const },
      { role: 'Officer' as const, module: 'routes' as const, level: 'view' as const },
    ]
    await updatePermissions(entries, 'Restored the default permissions', { restoredDefaults: true })
    expect(sent()).toEqual({ entries, reason: 'Restored the default permissions', restoredDefaults: true })
  })
})
