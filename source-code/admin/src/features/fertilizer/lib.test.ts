import { describe, expect, it } from 'vitest'
import {
  availabilityLabel,
  committedSummary,
  coverageDisplay,
  coverLabel,
  fefoPrefix,
  holdsStock,
  isOpenDemand,
  itemsBelowDemand,
  nextInQueue,
  positionLabel,
  queueHref,
  queueParams,
  queueRows,
  readQueueFilters,
  readStockFilters,
  requestsToDecide,
  CANT_MEET,
  stockParams,
  stockRows,
  fixedPriceLabel,
  priceTodayLabel,
  requestKindLabel,
} from './lib'
import type { FertilizerRequest, ItemPosition } from './types'

const req = (id: string, status: FertilizerRequest['status'], requestedDate: string, extra: Partial<FertilizerRequest> = {}) =>
  ({ id, status, requestedDate, estateName: 'Green Valley Estate', item: 'Urea', origin: 'web', orderRef: null, ...extra }) as FertilizerRequest

describe('FERT-05 filters live in the URL', () => {
  it('round-trips, with "To decide" as the default tab and unknown tabs ignored', () => {
    const f = { tab: 'closed', search: 'urea', status: 'Rejected', origin: 'web', item: 'Urea', scope: 'holding', kind: 'Beneficiary' }
    expect(readQueueFilters(queueParams(f))).toEqual(f)
    expect(readQueueFilters(new URLSearchParams())).toEqual({ tab: 'decide', search: '', status: '', origin: '', item: '', scope: '', kind: '' })
    expect(readQueueFilters(new URLSearchParams('kind=Seeds')).kind).toBe('')
    expect(readQueueFilters(new URLSearchParams('scope=nope')).scope).toBe('')
    expect(readQueueFilters(new URLSearchParams('tab=nope')).tab).toBe('decide')
    expect(queueParams({ tab: 'decide', search: '', status: '', origin: '' }).toString()).toBe('')
  })
})

describe('queueRows + nextInQueue — "Next request" follows the queue', () => {
  const all = [
    req('FR-3', 'Requested', '2026-10-20'),
    req('FR-1', 'Requested', '2026-10-01'),
    req('FR-2', 'Awaiting manager approval', '2026-10-10'),
    req('FR-4', 'Delivered', '2026-10-05'),
    req('FR-5', 'Requested', '2026-10-15', { estateName: 'Hilltop Estate' }),
  ]
  const decide = { tab: 'decide', search: '', status: '', origin: '' }

  it('lists the decide tab oldest first, other tabs newest first', () => {
    expect(queueRows(all, decide).map((r) => r.id)).toEqual(['FR-1', 'FR-2', 'FR-5', 'FR-3'])
    expect(queueRows(all, { ...decide, tab: 'all' }).map((r) => r.id)[0]).toBe('FR-3')
  })

  it('applies the search filter', () => {
    expect(queueRows(all, { ...decide, search: 'hilltop' }).map((r) => r.id)).toEqual(['FR-5'])
  })

  it('moves to the row after the current one while it is still listed', () => {
    expect(nextInQueue(queueRows(all, decide), 'FR-2')?.id).toBe('FR-5')
    expect(nextInQueue(queueRows(all, decide), 'FR-3')).toBeNull()
  })

  it('a decided request that left the tab hands over to the first row', () => {
    const afterRejecting = all.map((r) => (r.id === 'FR-1' ? { ...r, status: 'Rejected' as const } : r))
    expect(nextInQueue(queueRows(afterRejecting, decide), 'FR-1')?.id).toBe('FR-2')
  })
})

describe('Coverage column — capped', () => {
  it('shows ">999%" instead of 4333%, draws the bar from the capped value, and says "No demand" with nothing pending', () => {
    expect(coverageDisplay(1300 / 30)).toEqual({ text: '>999%', barPct: 100 })
    expect(coverageDisplay(0.75)).toEqual({ text: '75%', barPct: 75 })
    expect(coverageDisplay(1.5)).toEqual({ text: '150%', barPct: 100 })
    expect(coverageDisplay(-0.2)).toEqual({ text: '0%', barPct: 0 })
    expect(coverageDisplay(null)).toEqual({ text: 'No demand', barPct: null })
  })
})

describe('request availability wording — reads the server verdict', () => {
  const base = { available: 1300, fefo: [], expiringBatch: null }
  it('"expiring" names the batch date and days left, so it is never read as "expired"', () => {
    expect(
      availabilityLabel({ ...base, verdict: 'covered-expiring', expiringBatch: { expiryDate: '2026-11-12', daysToExpiry: 14 } }, 30).text,
    ).toBe('✓ Covered · uses batch expiring 12 Nov (14 days)')
    expect(availabilityLabel({ ...base, verdict: 'covered' }, 30).text).toBe('✓ Covered')
  })
  it('says when the only stock has expired', () => {
    expect(availabilityLabel({ ...base, available: 0, verdict: 'none-expired' }, 77)).toEqual({
      text: '✕ Not available (stock expired)',
      tone: 'danger',
    })
  })
})

describe('FERT-01 reads the server status — never recomputes it', () => {
  const pos = (status: ItemPosition['status'], extra: Partial<ItemPosition> = {}) =>
    ({ item: status, status, shortKg: 0, available: 0, pendingDemand: 0, ...extra }) as ItemPosition
  it('"Items below demand" = Out of stock or Short, as the server marked them', () => {
    const list = [pos('Out of stock'), pos('Short', { shortKg: 50 }), pos('Fully committed'), pos('Expiring soon'), pos('Healthy')]
    expect(itemsBelowDemand(list).map((p) => p.status)).toEqual(['Out of stock', 'Short'])
    expect(positionLabel(list[1])).toBe('Short 50 kg')
    expect(positionLabel(list[2])).toBe('Fully committed')
  })
  it('a partial approval previews the first kg of the server FEFO plan', () => {
    const plan = [
      { batchId: 'FB-0002', lotNumber: 'A', expiryDate: '2026-11-15', daysToExpiry: 17, take: 20 },
      { batchId: 'FB-0001', lotNumber: 'B', expiryDate: '2026-12-01', daysToExpiry: 33, take: 50 },
    ]
    expect(fefoPrefix(plan, 30).map((s) => [s.batchId, s.take])).toEqual([
      ['FB-0002', 20],
      ['FB-0001', 10],
    ])
  })
})

describe('deep-link scopes — the list a card or alert opens', () => {
  const all = [
    req('FR-1', 'Approved', '2026-10-01', { committedKg: 100 }),
    req('FR-2', 'Needs review', '2026-10-02', { committedKg: 200, item: 'TSP' }),
    req('FR-3', 'Requested', '2026-10-03', { committedKg: 0 }),
    req('FR-4', 'Awaiting manager approval', '2026-10-04', { committedKg: 600 }),
    req('FR-5', 'Delivered', '2026-10-05', { committedKg: 0 }),
    req('FR-6', 'Approved', '2026-10-06', { committedKg: 0, item: 'TSP' }), // fully picked
  ]
  const base = { tab: 'all', search: '', status: '', origin: '' }

  it('"holding stock" lists exactly the requests the committed card counts', () => {
    const rows = queueRows(all, { ...base, scope: 'holding' })
    expect(rows.map((r) => r.id).sort()).toEqual(['FR-1', 'FR-2', 'FR-4'])
    expect(rows).toHaveLength(committedSummary([], all).count)
    expect(rows.every(holdsStock)).toBe(true)
  })

  it('"open" + item lists what a usable batch could serve', () => {
    const rows = queueRows(all, { ...base, scope: 'open', item: 'Urea' })
    expect(rows.map((r) => r.id).sort()).toEqual(['FR-1', 'FR-3', 'FR-4'])
    expect(rows.every(isOpenDemand)).toBe(true)
  })

  it('builds the link from the same filters', () => {
    expect(queueHref({ tab: 'all', item: 'Muriate of Potash', scope: 'open' })).toBe(
      '/fertilizer/requests?tab=all&item=Muriate+of+Potash&scope=open',
    )
    expect(queueHref({})).toBe('/fertilizer/requests')
  })
})

describe('coverLabel — Expiry Alerts', () => {
  it('says what fits whole, and nothing for an expired batch', () => {
    expect(coverLabel({ count: 2, coveredKg: 130, requestedKg: 730 })).toBe(
      'can fully cover 2 requests (130 kg of 730 kg requested)',
    )
    expect(coverLabel({ count: 0, coveredKg: 0, requestedKg: 400 })).toMatch(/can't fully cover any/)
    expect(coverLabel({ count: 0, coveredKg: 0, requestedKg: 0 })).toBe('no open requests for this item')
    expect(coverLabel(null)).toBeNull()
  })
})

describe('FERT-01 cards — each count equals the list it opens', () => {
  const pos = (item: string, status: ItemPosition['status'], extra: Partial<ItemPosition> = {}) =>
    ({ item, status, category: 'Fertilizer', committed: 0, committedValueRs: 0, available: 0, ...extra }) as ItemPosition
  const positions = [
    pos('Urea', 'Healthy', { committed: 700 }),
    pos('Muriate of Potash', 'Out of stock', { committed: 500 }),
    pos('TSP', 'Short', { committed: 200 }),
    pos('Dolomite', 'Expiring soon', { committed: 100 }),
    pos('Rice', 'Fully committed', { committed: 350 }),
  ]
  const requests = [
    req('FR-1', 'Ready for dispatch', '2026-10-01', { committedKg: 400 }),
    req('FR-3', 'Needs review', '2026-10-03', { committedKg: 200 }),
    req('FR-6', 'Approved', '2026-10-06', { committedKg: 300 }),
    req('FR-12', 'Approved', '2026-10-12', { committedKg: 100, staleCommittedKg: 100 }),
    req('FR-13', 'Requested', '2026-10-13', { committedKg: 0, quantityKg: 77 }),
    req('FR-14', 'Awaiting manager approval', '2026-10-14', { committedKg: 600 }),
    req('FR-15', 'Requested', '2026-10-15', { committedKg: 0, quantityKg: 100 }),
    req('FR-16', 'Delivered', '2026-10-16', { committedKg: 0 }),
  ]
  /** the rows the queue shows for a card's link */
  const opened = (href: string) => queueRows(requests, readQueueFilters(new URLSearchParams(href.split('?')[1] ?? '')))

  it("card 1: items that can't meet pending = the filtered stock table", () => {
    const table = stockRows(positions, readStockFilters(stockParams({ search: '', category: '', coverage: CANT_MEET })))
    expect(table.map((p) => p.item)).toEqual(['Muriate of Potash', 'TSP'])
    expect(table).toHaveLength(itemsBelowDemand(positions).length)
  })

  it('card 2: requests pending approval = the To decide tab', () => {
    const card = requestsToDecide(requests)
    expect(card.map((r) => r.id)).toEqual(['FR-13', 'FR-14', 'FR-15'])
    expect(opened(queueHref({ tab: 'decide' }))).toEqual(card)
  })

  it('card 3: committed requests = the holding-stock list, whatever their status', () => {
    const count = committedSummary(positions, requests).count
    expect(count).toBe(5)
    expect(opened(queueHref({ tab: 'all', scope: 'holding' }))).toHaveLength(count)
    expect(committedSummary(positions, requests).kg).toBe(1850)
  })
})

describe('#192 PR 2 — beneficiary requests in the queue and on the request page', () => {
  it('the Kind filter keeps one kind; a request without a kind (older server) counts as fertilizer', () => {
    const all = [
      req('FR-1', 'Requested', '2026-10-01', { item: 'Urea' }),
      req('FR-2', 'Requested', '2026-10-02', { item: 'Rice', kind: 'Beneficiary', noCharge: true }),
      req('FR-3', 'Requested', '2026-10-03', { item: 'TSP', kind: 'Fertilizer' }),
    ]
    const f = { tab: 'decide', search: '', status: '', origin: '' }
    expect(queueRows(all, { ...f, kind: 'Beneficiary' }).map((r) => r.id)).toEqual(['FR-2'])
    expect(queueRows(all, { ...f, kind: 'Fertilizer' }).map((r) => r.id)).toEqual(['FR-1', 'FR-3'])
    expect(queueRows(all, f)).toHaveLength(3)
  })

  it('labels: kind, today\'s price and the fixed price say "No charge" for a free beneficiary item', () => {
    expect(requestKindLabel('Beneficiary')).toBe('Beneficiary item')
    expect(requestKindLabel(undefined)).toBe('Fertilizer')
    expect(priceTodayLabel({ noCharge: true }, null, false)).toBe('No charge')
    expect(priceTodayLabel({ noCharge: false }, null, false)).toBe('No price set')
    expect(priceTodayLabel({}, null, true)).toBe('…')
    expect(priceTodayLabel({ noCharge: false }, 90, false)).toMatch(/90/)
    expect(fixedPriceLabel({ noCharge: true, ratePerKg: 0 })).toBe('No charge')
    expect(fixedPriceLabel({ noCharge: true, ratePerKg: null })).toBe('—')
    expect(fixedPriceLabel({ noCharge: false, ratePerKg: 90 })).toMatch(/90.*\/kg/)
  })
})
