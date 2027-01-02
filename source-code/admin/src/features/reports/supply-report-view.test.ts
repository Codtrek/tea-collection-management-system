import { describe, expect, it } from 'vitest'
import {
  NO_BENEFICIARY_DISTRIBUTION,
  readSupplyView,
  supplyCsv,
  supplyCsvName,
  supplyQuery,
  supplyViewParams,
} from './supply-report-view'
import type { SupplyReport } from './types'

const report = (over: Partial<SupplyReport> = {}): SupplyReport => ({
  kind: 'fertilizer',
  period: { kind: 'month', month: '2026-11', from: '2026-11-01', to: '2026-11-30', label: 'November 2026', partial: false },
  today: '2026-12-30',
  monthsWithData: ['2026-11'],
  filters: {},
  items: ['Urea'],
  totals: {
    suppliedKg: 700,
    workedOutKg: 200,
    unknownBatches: 1,
    deliveredKg: 100,
    deliveries: 1,
    undatedDeliveredKg: 0,
    adHocKg: 0,
    issuedToAgentsKg: 120,
    returnedKg: 0,
    writtenOffKg: 0,
    requests: 1,
    requestedKg: 100,
    approvedKg: 100,
    valueRs: 9000,
  },
  byItem: [],
  byEstate: [],
  receipts: [
    { date: '2026-11-02', batchRef: 'FB-0001', item: 'Urea', unit: 'kg', supplier: 'Agri, Co', lotNumber: null, kg: 500, source: 'movement' },
    { date: '2026-11-03', batchRef: 'FB-0002', item: 'Urea', unit: 'kg', supplier: null, lotNumber: 'L1', kg: 200, source: 'worked_out' },
    { date: '2026-11-04', batchRef: 'FB-0003', item: 'Urea', unit: 'kg', supplier: null, lotNumber: null, kg: null, source: 'unknown' },
  ],
  deliveries: [],
  noDistribution: false,
  everDistributed: true,
  supplyIsFactoryWide: true,
  options: { routes: [{ id: 3, name: 'Route 3' }], estates: [] },
  ...over,
})

describe('RPT-05 view state lives in the URL', () => {
  it('round-trips every filter, so a link reproduces the view', () => {
    const qs = 'from=2026-05-01&to=2026-10-31&item=Urea&route=3&estate=42&tab=receipts'
    const v = readSupplyView(new URLSearchParams(qs))
    expect(v).toMatchObject({ from: '2026-05-01', to: '2026-10-31', item: 'Urea', routeId: 3, estateId: 42, tab: 'receipts' })
    expect(supplyViewParams(v).toString()).toBe(qs)
    expect(supplyQuery(v)).not.toHaveProperty('tab')
  })

  it('keeps defaults out of the URL and ignores unknown tabs', () => {
    const v = readSupplyView(new URLSearchParams('tab=agents'))
    expect(v.tab).toBe('item')
    expect(supplyViewParams(v).toString()).toBe('')
  })
})

describe('RPT-05 export', () => {
  it('marks each receipt recorded, worked out or unknown — never a guessed kg', () => {
    const csv = supplyCsv(report(), readSupplyView(new URLSearchParams('tab=receipts')))
    const lines = csv.split('\r\n')
    expect(lines).toContain('Date,Batch,Item,Supplier,Lot,Received kg,Source')
    expect(lines).toContain('2026-11-02,FB-0001,Urea,"Agri, Co",,500.0,recorded')
    expect(lines).toContain('2026-11-03,FB-0002,Urea,,L1,200.0,worked out')
    expect(lines).toContain('2026-11-04,FB-0003,Urea,,,unknown,unknown')
  })

  it('says on the beneficiary export when nothing has been distributed yet', () => {
    const r = report({ kind: 'beneficiary', everDistributed: false, noDistribution: true })
    const csv = supplyCsv(r, readSupplyView(new URLSearchParams()))
    expect(csv).toContain(NO_BENEFICIARY_DISTRIBUTION)
    expect(supplyCsv(report(), readSupplyView(new URLSearchParams()))).not.toContain(NO_BENEFICIARY_DISTRIBUTION)
  })

  it('names the file after the kind, period and table', () => {
    expect(supplyCsvName(report(), readSupplyView(new URLSearchParams('tab=deliveries')))).toBe(
      'fertilizer-supply-2026-11-deliveries.csv',
    )
  })
})

describe('#192 PR 2 — the item table\'s category', () => {
  const row = (item: string, category: string | null) => ({
    item,
    category,
    suppliedKg: 0,
    workedOutKg: 0,
    unknownBatches: 0,
    deliveredKg: 0,
    adHocKg: 0,
    writtenOffKg: 0,
    returnedKg: 0,
    requests: 1,
    requestedKg: 10,
    approvedKg: 0,
    today: null,
  })
  it('the Beneficiary Item Report CSV has a Category column; the fertilizer one does not', () => {
    const ben = supplyCsv(
      report({ kind: 'beneficiary', byItem: [row('Dhal', 'Food')] }),
      readSupplyView(new URLSearchParams()),
    )
    expect(ben).toContain('Item,Category,Received kg')
    expect(ben).toContain('Dhal,Food,')
    const fert = supplyCsv(report({ byItem: [row('Urea', null)] }), readSupplyView(new URLSearchParams()))
    expect(fert).not.toContain('Category')
  })
})
