import { describe, expect, it } from 'vitest'
import { queueParams, queueRows, readQueueFilters, reapplyDateFrom, tabCounts } from './membership-filters'
import type { MembershipRequestRow } from './types'

const row = (over: Partial<MembershipRequestRow>): MembershipRequestRow => ({
  id: 1,
  estateId: 'EST-0001',
  estateName: 'Green Valley',
  ownerName: 'K. Perera',
  ownerPhone: '0771234567',
  location: 'Kandy',
  address: null,
  areaAcres: 2,
  lat: null,
  lng: null,
  registeredOn: '2026-12-01',
  status: 'pending',
  statusLabel: 'Pending',
  requestedAt: '2026-12-01T00:00:00.000Z',
  decidedAt: null,
  decidedByName: null,
  reason: null,
  reapplyAfter: null,
  waiting: false,
  routeId: null,
  routeName: null,
  supplierNo: null,
  payoutMethod: null,
  hasBankDetails: false,
  ...over,
})

const ROWS = [
  row({ id: 1 }),
  row({ id: 2, estateName: 'Hill Top', estateId: 'EST-0002', ownerPhone: '077 555 1234' }),
  row({ id: 3, status: 'rejected', waiting: true }),
  row({ id: 4, status: 'rejected', waiting: false }),
  row({ id: 5, status: 'approved' }),
]

describe('estate requests filters', () => {
  it('opens on Pending; the dashboard and audit links round-trip', () => {
    expect(readQueueFilters(new URLSearchParams())).toEqual({ tab: 'pending', search: '', waitingOnly: false, request: null })
    const f = readQueueFilters(new URLSearchParams('status=rejected&waiting=1&request=12&q=hill'))
    expect(f).toEqual({ tab: 'rejected', search: 'hill', waitingOnly: true, request: 12 })
    expect(queueParams(f).toString()).toBe('status=rejected&q=hill&waiting=1&request=12')
    // the dashboard's own link is the default tab
    expect(queueParams(readQueueFilters(new URLSearchParams('status=pending'))).toString()).toBe('')
    // junk falls back instead of breaking the page
    expect(readQueueFilters(new URLSearchParams('status=nope&request=abc'))).toMatchObject({ tab: 'pending', request: null })
  })

  it('counts each tab; All counts everything', () => {
    expect(tabCounts(ROWS)).toEqual({ pending: 2, approved: 1, rejected: 2, suspended: 0, all: 5 })
  })

  it('search matches estate, number, owner or phone digits; "still waiting" narrows Rejected', () => {
    const f = readQueueFilters(new URLSearchParams())
    expect(queueRows(ROWS, { ...f, search: 'hill' }).map((r) => r.id)).toEqual([2])
    expect(queueRows(ROWS, { ...f, search: 'est-0002' }).map((r) => r.id)).toEqual([2])
    expect(queueRows(ROWS, { ...f, search: '5551234' }).map((r) => r.id)).toEqual([2])
    expect(queueRows(ROWS, { ...f, tab: 'rejected' }).map((r) => r.id)).toEqual([3, 4])
    expect(queueRows(ROWS, { ...f, tab: 'rejected', waitingOnly: true }).map((r) => r.id)).toEqual([3])
  })

  it('the re-request date is the wait from now', () => {
    expect(reapplyDateFrom(new Date('2026-12-12T06:00:00Z'), 14).toISOString()).toBe('2026-12-26T06:00:00.000Z')
  })
})
