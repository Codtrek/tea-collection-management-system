import { describe, expect, it } from 'vitest'
import type { ModuleKey } from '@/types'
import {
  allowedLevels,
  cellLock,
  describeChange,
  diffMatrix,
  LEVEL_LABELS,
  needsReason,
  PERMISSION_CATALOG,
  RESTORE_REASON,
  restoreDraft,
  type Matrix,
} from './permission-catalog'

// every ModuleKey, once: the type checker refuses this object if a key is added to ModuleKey and not here
const EVERY_KEY: Record<ModuleKey, true> = {
  dashboard: true,
  collection: true,
  fertilizer: true,
  estateOwners: true,
  estateAdvances: true,
  estateMemberships: true,
  holidayCalendar: true,
  holidayStatutory: true,
  payroll: true,
  advances: true,
  employees: true,
  attendance: true,
  performance: true,
  reports: true,
  expenses: true,
  itemPrices: true,
  payRates: true,
  bankFiles: true,
  bankFilesCancel: true,
  dispatch: true,
  routes: true,
  grading: true,
  gradingApproval: true,
  fertilizerApproval: true,
  fertilizerManagerApproval: true,
  administration: true,
}
const ALL_KEYS = Object.keys(EVERY_KEY) as ModuleKey[]

describe('permission catalog', () => {
  it('every permission key is a matrix row, exactly once', () => {
    const listed = new Set(PERMISSION_CATALOG.map((i) => i.key))
    expect(listed.size).toBe(PERMISSION_CATALOG.length)
    expect(ALL_KEYS.filter((k) => !listed.has(k))).toEqual([])
    expect(PERMISSION_CATALOG.every((i) => i.label && i.description)).toBe(true)
  })

  it('full level names, never blank', () => {
    expect(Object.values(LEVEL_LABELS)).toEqual(['None', 'View', 'Edit', 'Approve'])
  })

  it('locks: Administrator pinned except the separated keys, which offer only None / View', () => {
    expect(cellLock('Administrator', 'collection')).toBe('pinned')
    expect(cellLock('Administrator', 'gradingApproval')).toBe('capped')
    expect(allowedLevels('Administrator', 'expenses')).toEqual(['none', 'view'])
    // estate join requests: the Officer or Manager decides, the Administrator audits
    expect(allowedLevels('Administrator', 'estateMemberships')).toEqual(['none', 'view'])
    // cancelling a bank payment file: someone other than the Administrator confirms
    expect(allowedLevels('Administrator', 'bankFilesCancel')).toEqual(['none', 'view'])
    expect(cellLock('Manager', 'collection')).toBeNull()
    expect(allowedLevels('Officer', 'collection')).toEqual(['none', 'view', 'edit', 'approve'])
  })
})

describe('dirty state and the reason rule', () => {
  const saved: Matrix = {
    Administrator: { collection: 'approve', expenses: 'view' },
    Officer: { expenses: 'edit', dispatch: 'view' },
    Manager: { dispatch: 'approve' },
  }

  it('lists only changed, editable cells; a missing cell counts as None', () => {
    const draft: Matrix = {
      ...saved,
      Officer: { expenses: 'view', dispatch: 'view', collection: 'none' },
      Administrator: { collection: 'view', expenses: 'none' }, // pinned cell ignored
    }
    const changes = diffMatrix(saved, draft)
    expect(changes.map(describeChange)).toEqual([
      'Administrator · Daily expenses: View → None',
      'Officer · Daily expenses: Edit → View',
    ])
  })

  it('needs a reason for approve (either side) or a finance key', () => {
    expect(needsReason([{ role: 'Officer', key: 'dispatch', from: 'view', to: 'edit' }])).toBe(false)
    expect(needsReason([{ role: 'Manager', key: 'dispatch', from: 'approve', to: 'edit' }])).toBe(true)
    expect(needsReason([{ role: 'Officer', key: 'expenses', from: 'edit', to: 'view' }])).toBe(true)
  })
})

describe('Restore defaults (#190)', () => {
  const defaults: Matrix = {
    Administrator: { dashboard: 'approve', administration: 'approve', expenses: 'view' },
    Officer: { dashboard: 'view', routes: 'view', payroll: 'edit' },
    Manager: { dashboard: 'view', payroll: 'view' },
  }

  it('already the defaults: nothing to restore', () => {
    expect(restoreDraft(structuredClone(defaults), defaults)).toEqual({ kind: 'already' })
  })

  it('lists customised cells, never-had keys (None → …) and dropped Administrator cells', () => {
    const saved: Matrix = {
      // the Administrator's dashboard row was dropped
      Administrator: { administration: 'approve', expenses: 'view' },
      // routes customised, payroll never had
      Officer: { dashboard: 'view', routes: 'approve' },
      Manager: { dashboard: 'view', payroll: 'view' },
    }
    const plan = restoreDraft(saved, defaults)
    expect(plan.kind).toBe('restore')
    if (plan.kind !== 'restore') return
    expect(plan.draft).toEqual(defaults)
    expect(plan.draft).not.toBe(defaults)
    expect(plan.changes).toEqual(
      expect.arrayContaining([
        { role: 'Administrator', key: 'dashboard', from: 'none', to: 'approve' },
        { role: 'Officer', key: 'routes', from: 'approve', to: 'view' },
        { role: 'Officer', key: 'payroll', from: 'none', to: 'edit' },
      ]),
    )
    expect(plan.changes).toHaveLength(3)
  })

  it('a normal save still skips the pinned cells; Restore defaults includes them', () => {
    const saved: Matrix = { Administrator: { dashboard: 'none' } }
    const draft: Matrix = { Administrator: { dashboard: 'approve' } }
    expect(diffMatrix(saved, draft)).toEqual([])
    expect(diffMatrix(saved, draft, { includePinned: true })).toEqual([
      { role: 'Administrator', key: 'dashboard', from: 'none', to: 'approve' },
    ])
  })

  it('the pre-filled reason', () => {
    expect(RESTORE_REASON).toBe('Restored the default permissions')
  })
})
