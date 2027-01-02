import { toCsv, type CsvColumn } from '@/lib/csv'
import type {
  ReceiptSource,
  SupplyDeliveryRow,
  SupplyEstateRow,
  SupplyItemRow,
  SupplyKind,
  SupplyReceiptRow,
  SupplyReport,
  SupplyReportQuery,
  SupplyTab,
} from './types'

/*
  RPT-05's view state lives in the URL, like the other reports: ?month= | ?from=&to= |
  ?thisMonth=1, plus item / route / estate / tab. Defaults stay out of the URL. Pure — unit-tested
  in supply-report-view.test.ts.
*/

export interface SupplyView extends SupplyReportQuery {
  tab: SupplyTab
}

const TABS: SupplyTab[] = ['item', 'estate', 'receipts', 'deliveries']
const isDate = (v: string | null): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v)
const isMonth = (v: string | null): v is string => !!v && /^\d{4}-(0[1-9]|1[0-2])$/.test(v)
const id = (v: string | null) => (v && /^\d+$/.test(v) ? Number(v) : undefined)

export const KIND_TITLE: Record<SupplyKind, string> = {
  fertilizer: 'Fertilizer Supply Report',
  beneficiary: 'Beneficiary Item Report',
}

export const KIND_PATH: Record<SupplyKind, string> = {
  fertilizer: '/reports/fertilizer',
  beneficiary: '/reports/beneficiary-items',
}

/** Said on the beneficiary page while nothing of it has ever gone out — nothing is invented. */
export const NO_BENEFICIARY_DISTRIBUTION =
  'No beneficiary items have been distributed yet — only stock received and requests are shown.'

export function readSupplyView(p: URLSearchParams): SupplyView {
  const tab = p.get('tab') as SupplyTab | null
  const item = p.get('item')
  const from = p.get('from')
  const to = p.get('to')
  const view: SupplyView = {
    tab: tab && TABS.includes(tab) ? tab : 'item',
    item: item ? item.slice(0, 100) : undefined,
    routeId: id(p.get('route')),
    estateId: id(p.get('estate')),
  }
  if (p.get('thisMonth') === '1') view.thisMonth = true
  else if (isDate(from) && isDate(to) && from <= to) Object.assign(view, { from, to })
  else if (isMonth(p.get('month'))) view.month = p.get('month')!
  return view
}

export function supplyViewParams(v: SupplyView): URLSearchParams {
  const p = new URLSearchParams()
  if (v.thisMonth) p.set('thisMonth', '1')
  else if (v.from && v.to) {
    p.set('from', v.from)
    p.set('to', v.to)
  } else if (v.month) p.set('month', v.month)
  if (v.item) p.set('item', v.item)
  if (v.routeId !== undefined) p.set('route', String(v.routeId))
  if (v.estateId !== undefined) p.set('estate', String(v.estateId))
  if (v.tab !== 'item') p.set('tab', v.tab)
  return p
}

export function supplyQuery(v: SupplyView): SupplyReportQuery {
  return { month: v.month, from: v.from, to: v.to, thisMonth: v.thisMonth, item: v.item, routeId: v.routeId, estateId: v.estateId }
}

export const SOURCE_LABEL: Record<ReceiptSource, string> = {
  movement: 'Recorded',
  worked_out: 'Worked out',
  unknown: 'Unknown',
}

/** "Item: Urea · Route: Route 3" — what the report was filtered by. */
export function supplyFilterSummary(report: SupplyReport, v: SupplyView): string {
  const parts: string[] = []
  const route = report.options.routes.find((r) => r.id === v.routeId)
  const estate = report.options.estates.find((e) => e.id === v.estateId)
  if (v.item) parts.push(`Item: ${v.item}`)
  if (route) parts.push(`Route: ${route.name}`)
  if (estate) parts.push(`Estate: ${estate.name}`)
  return parts.length ? parts.join(' · ') : 'No filters'
}

/* ── Export (CSV, opens in Excel) ── */

const kg = (v: number | null | undefined) => (v === null || v === undefined ? '' : v.toFixed(1))
const rs = (v: number | null | undefined) => (v === null || v === undefined ? '' : v.toFixed(2))

const ITEM_COLUMNS: CsvColumn<SupplyItemRow>[] = [
  { header: 'Item', value: (r) => r.item },
  { header: 'Received kg', value: (r) => kg(r.suppliedKg) },
  { header: 'Of which worked out kg', value: (r) => kg(r.workedOutKg) },
  { header: 'Batches with unknown kg', value: (r) => r.unknownBatches },
  { header: 'Delivered to estates kg', value: (r) => kg(r.deliveredKg) },
  { header: 'Issued without a request kg', value: (r) => kg(r.adHocKg) },
  { header: 'Written off kg', value: (r) => kg(r.writtenOffKg) },
  { header: 'Returned kg', value: (r) => kg(r.returnedKg) },
  { header: 'Requests', value: (r) => r.requests },
  { header: 'Requested kg', value: (r) => kg(r.requestedKg) },
  { header: 'Approved kg', value: (r) => kg(r.approvedKg) },
  { header: 'On hand today kg', value: (r) => kg(r.today?.onHand) },
  { header: 'Committed today kg', value: (r) => kg(r.today?.committed) },
  { header: 'Available today kg', value: (r) => kg(r.today?.available) },
]

/** The Beneficiary Item Report's item table also says each item's category (#192 PR 2). */
const BENEFICIARY_ITEM_COLUMNS: CsvColumn<SupplyItemRow>[] = [
  ITEM_COLUMNS[0],
  { header: 'Category', value: (r) => r.category ?? '' },
  ...ITEM_COLUMNS.slice(1),
]

const ESTATE_COLUMNS: CsvColumn<SupplyEstateRow>[] = [
  { header: 'Estate', value: (r) => r.estateName },
  { header: 'Route', value: (r) => r.routeName ?? '' },
  { header: 'Requests', value: (r) => r.requests },
  { header: 'Requested kg', value: (r) => kg(r.requestedKg) },
  { header: 'Approved kg', value: (r) => kg(r.approvedKg) },
  { header: 'Delivered kg', value: (r) => kg(r.deliveredKg) },
  { header: 'Issued without a request kg', value: (r) => kg(r.adHocKg) },
  { header: 'Charged Rs', value: (r) => rs(r.valueRs) },
]

const RECEIPT_COLUMNS: CsvColumn<SupplyReceiptRow>[] = [
  { header: 'Date', value: (r) => r.date },
  { header: 'Batch', value: (r) => r.batchRef },
  { header: 'Item', value: (r) => r.item },
  { header: 'Supplier', value: (r) => r.supplier ?? '' },
  { header: 'Lot', value: (r) => r.lotNumber ?? '' },
  { header: 'Received kg', value: (r) => (r.kg === null ? 'unknown' : kg(r.kg)) },
  { header: 'Source', value: (r) => SOURCE_LABEL[r.source].toLowerCase() },
]

const DELIVERY_COLUMNS: CsvColumn<SupplyDeliveryRow>[] = [
  { header: 'Date', value: (r) => r.date },
  { header: 'Request', value: (r) => r.requestRef },
  { header: 'Estate', value: (r) => r.estateName },
  { header: 'Route', value: (r) => r.routeName ?? '' },
  { header: 'Item', value: (r) => r.item },
  { header: 'Delivered kg', value: (r) => kg(r.kg) },
  { header: 'Outcome', value: (r) => r.outcome },
  { header: 'Agent', value: (r) => r.agentName ?? '' },
  { header: 'Charged Rs', value: (r) => rs(r.valueRs) },
  { header: 'Source', value: (r) => (r.source === 'attempt' ? 'delivery' : 'request (no delivery recorded)') },
]

const TAB_NAME: Record<SupplyTab, string> = { item: 'By item', estate: 'By estate', receipts: 'Receipts', deliveries: 'Deliveries' }

/** The open tab's rows exactly as the server computed them, with a short preamble. */
export function supplyCsv(report: SupplyReport, v: SupplyView): string {
  const preamble = [
    KIND_TITLE[report.kind],
    `Period: ${report.period.label}${report.period.partial ? ' (in progress)' : ''}`,
    `Filters: ${supplyFilterSummary(report, v)}`,
    `Table: ${TAB_NAME[v.tab]}`,
    'Received kg: each batch\'s recorded receipt; "worked out" = today\'s kg + what went out + written off − returned (batches registered before receipts were recorded); "unknown" = the ledger cannot say',
    ...(report.kind === 'beneficiary' && !report.everDistributed ? [NO_BENEFICIARY_DISTRIBUTION] : []),
    '',
  ].map((line) => (/[",]/.test(line) ? `"${line.replace(/"/g, '""')}"` : line))
  const body =
    v.tab === 'estate'
      ? toCsv(ESTATE_COLUMNS, report.byEstate)
      : v.tab === 'receipts'
        ? toCsv(RECEIPT_COLUMNS, report.receipts)
        : v.tab === 'deliveries'
          ? toCsv(DELIVERY_COLUMNS, report.deliveries)
          : toCsv(report.kind === 'beneficiary' ? BENEFICIARY_ITEM_COLUMNS : ITEM_COLUMNS, report.byItem)
  return [...preamble, body].join('\r\n')
}

/** "fertilizer-supply-2026-11-receipts.csv" */
export function supplyCsvName(report: SupplyReport, v: SupplyView): string {
  const period = report.period.month ?? `${report.period.from}_${report.period.to}`
  const kind = report.kind === 'fertilizer' ? 'fertilizer-supply' : 'beneficiary-items'
  return `${kind}-${period}-${v.tab}.csv`
}
