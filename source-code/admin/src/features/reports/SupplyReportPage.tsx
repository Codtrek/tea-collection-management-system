import { useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { Link, useSearchParams } from 'react-router-dom'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { AlertTriangle, ClipboardList, Info, Loader2, PackageCheck, PackageMinus, Truck, X } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { ReportViewer } from './ReportViewer'
import { HorizontalBarChartCard } from '@/components/charts/ChartCard'
import { SummaryCard } from '@/components/data/SummaryCard'
import { DataTable, type Column } from '@/components/data/DataTable'
import { EmptyState } from '@/components/data/EmptyState'
import { ErrorState } from '@/components/data/ErrorState'
import { MonthPicker } from '@/components/patterns/MonthPicker'
import { Button } from '@/components/ui/Button'
import { Combobox } from '@/components/ui/Combobox'
import { Input } from '@/components/ui/Input'
import { Select } from '@/components/ui/Select'
import { StatusBadge, type BadgeTone } from '@/components/ui/StatusBadge'
import { Tabs } from '@/components/ui/Tabs'
import * as reportsService from '@/services/reports'
import { currentMonth, monthOptionsFor, shiftMonth } from '@/lib/month'
import { formatCompact, formatCurrency, formatDate, formatKg, formatNumber } from '@/lib/format'
import { downloadCsv } from '@/lib/csv'
import {
  KIND_TITLE,
  NO_BENEFICIARY_DISTRIBUTION,
  SOURCE_LABEL,
  readSupplyView,
  supplyCsv,
  supplyCsvName,
  supplyFilterSummary,
  supplyQuery,
  supplyViewParams,
  type SupplyView,
} from './supply-report-view'
import type {
  ReceiptSource,
  SupplyDeliveryRow,
  SupplyEstateRow,
  SupplyItemRow,
  SupplyKind,
  SupplyReceiptRow,
  SupplyReport,
  SupplyTab,
} from './types'

const TABS: { id: SupplyTab; label: string }[] = [
  { id: 'item', label: 'By item' },
  { id: 'estate', label: 'By estate' },
  { id: 'receipts', label: 'Stock received' },
  { id: 'deliveries', label: 'Deliveries' },
]

const SOURCE_TONE: Record<ReceiptSource, BadgeTone> = { movement: 'success', worked_out: 'warning', unknown: 'danger' }

const DESCRIPTION: Record<SupplyKind, string> = {
  fertilizer: 'Fertilizer received, delivered to estates, issued and written off, with the requests behind it.',
  beneficiary: 'Beneficiary items (such as rice) received, requested and distributed.',
}

const kgTick = (v: number) => formatCompact(v)

/*
  RPT-05 (#174) — one page for both kinds. Every figure comes from `GET /reports/supply`; the page
  recomputes none. "Today" columns are Fertilizer → Stock's own figures. The whole view lives in
  the URL.
*/
export function SupplyReportPage({ kind }: { kind: SupplyKind }) {
  const [params, setParams] = useSearchParams()
  const view = readSupplyView(params)
  const setView = (patch: Partial<SupplyView>) => setParams(supplyViewParams({ ...view, ...patch }), { replace: true })
  const setPeriod = (p: Pick<SupplyView, 'month' | 'from' | 'to' | 'thisMonth'>) =>
    setView({ month: undefined, from: undefined, to: undefined, thisMonth: undefined, ...p })
  const [printing, setPrinting] = useState(false)

  const query = supplyQuery(view)
  const { data: report, isPending, isError, isFetching, refetch } = useQuery({
    queryKey: ['reports', 'supply', kind, query],
    queryFn: () => reportsService.getSupplyReport(kind, query),
    placeholderData: keepPreviousData,
  })

  if (isPending) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="size-6 animate-spin text-text-muted" aria-hidden />
      </div>
    )
  }
  if (isError || !report || report.kind !== kind) {
    if (isFetching && !isError) {
      return (
        <div className="flex items-center justify-center py-24">
          <Loader2 className="size-6 animate-spin text-text-muted" aria-hidden />
        </div>
      )
    }
    return (
      <ErrorState
        title={`Couldn't load the ${KIND_TITLE[kind].toLowerCase()}`}
        description="Something went wrong fetching stock and request data."
        onRetry={() => void refetch()}
      />
    )
  }

  const thisMonth = currentMonth(report.today)
  const lastComplete = shiftMonth(thisMonth, -1)
  const monthOptions = monthOptionsFor(thisMonth, report.monthsWithData).map((o) =>
    o.value === thisMonth ? { ...o, label: `${o.label} so far` } : o,
  )
  const periodMode = view.thisMonth ? 'thisMonth' : view.from ? 'custom' : 'month'
  const placeFiltered = view.routeId !== undefined || view.estateId !== undefined
  const filtered = placeFiltered || !!view.item
  const estates = report.options.estates.filter((e) => view.routeId === undefined || e.routeId === view.routeId)
  const print = () => {
    flushSync(() => setPrinting(true))
    window.print()
    setPrinting(false)
  }
  // nothing delivered or issued: the second chart would be empty
  const anyOut = report.byItem.some((i) => i.deliveredKg > 0 || i.adHocKg > 0)
  const title = KIND_TITLE[kind]
  const noun = kind === 'fertilizer' ? 'fertilizer' : 'beneficiary items'

  return (
    <div>
      <PageHeader
        title={title}
        breadcrumb={[{ label: 'Home', to: '/dashboard' }, { label: 'Reports' }, { label: kind === 'fertilizer' ? 'Fertilizer' : 'Beneficiary items' }]}
        description={DESCRIPTION[kind]}
        actions={
          <Link to={`/fertilizer?category=${kind === 'fertilizer' ? 'Fertilizer' : 'Beneficiary'}`} className="text-sm font-medium text-primary hover:underline print:hidden">
            Stock today →
          </Link>
        }
      />

      {/* the filters are hidden on paper, so the printout says what it shows */}
      <p className="mb-4 hidden text-sm text-text print:block">
        <strong>{report.period.label}</strong>
        {report.period.partial && ' (in progress)'} · {supplyFilterSummary(report, view)} · {TABS.find((t) => t.id === view.tab)?.label} · printed{' '}
        {formatDate(report.today)}
      </p>

      <ReportViewer
        filtersClassName="flex flex-1 flex-col gap-3"
        summaryClassName="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
        actions={{
          onExportExcel: () => downloadCsv(supplyCsvName(report, view), supplyCsv(report, view)),
          onPrint: print,
        }}
        filters={
          <>
            <div className="flex flex-wrap items-end gap-3 print:hidden">
              <div className="w-44">
                <Select
                  label="Period"
                  value={periodMode}
                  onChange={(e) => {
                    const mode = e.target.value
                    if (mode === 'thisMonth') setPeriod({ thisMonth: true })
                    else if (mode === 'custom') setPeriod({ from: report.period.from, to: report.period.to })
                    else setPeriod({})
                  }}
                  options={[
                    { value: 'month', label: 'Month' },
                    { value: 'thisMonth', label: 'This month so far' },
                    { value: 'custom', label: 'Custom range' },
                  ]}
                />
              </div>
              {periodMode === 'month' && (
                <MonthPicker
                  month={report.period.month ?? lastComplete}
                  options={monthOptions}
                  ariaLabel="Report month"
                  onChange={(m) => setPeriod(m === thisMonth ? { thisMonth: true } : m === lastComplete ? {} : { month: m })}
                />
              )}
              {periodMode === 'custom' && (
                <>
                  <div className="w-40">
                    <Input
                      label="From"
                      type="date"
                      max={report.today}
                      value={view.from ?? report.period.from}
                      onChange={(e) => e.target.value && setPeriod({ from: e.target.value, to: view.to ?? report.period.to })}
                    />
                  </div>
                  <div className="w-40">
                    <Input
                      label="To"
                      type="date"
                      max={report.today}
                      value={view.to ?? report.period.to}
                      onChange={(e) => e.target.value && setPeriod({ from: view.from ?? report.period.from, to: e.target.value })}
                    />
                  </div>
                </>
              )}
              {isFetching && <Loader2 className="mb-2.5 size-4 animate-spin text-text-muted" aria-label="Updating" />}
            </div>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[180px_1fr_1.4fr_auto] print:hidden">
              <Select
                label="Item"
                placeholder="All items"
                value={view.item ?? ''}
                onChange={(e) => setView({ item: e.target.value || undefined })}
                options={report.items.map((i) => ({ value: i, label: i }))}
              />
              <Select
                label="Route"
                placeholder="All routes"
                value={view.routeId === undefined ? '' : String(view.routeId)}
                onChange={(e) => setView({ routeId: e.target.value ? Number(e.target.value) : undefined, estateId: undefined })}
                options={report.options.routes.map((r) => ({ value: String(r.id), label: r.name }))}
              />
              <Combobox
                label="Estate"
                placeholder="All estates — type to search"
                noun="estates"
                items={estates}
                value={view.estateId === undefined ? '' : String(view.estateId)}
                onChange={(key) => setView({ estateId: key ? Number(key) : undefined })}
                getKey={(e) => String(e.id)}
                getLabel={(e) => e.name}
                getMeta={(e) => e.routeName ?? ''}
              />
              <div className="flex items-end pb-1">
                {filtered && (
                  <Button size="sm" variant="ghost" onClick={() => setView({ item: undefined, routeId: undefined, estateId: undefined })}>
                    <X className="size-4" /> Clear
                  </Button>
                )}
              </div>
            </div>
            <p className="text-sm text-text-muted print:hidden">
              Showing <strong className="text-text">{report.period.label}</strong>
              {report.period.partial && ' — a period in progress'}
              {placeFiltered && ' · stock received and written off belong to the whole factory, so the route and estate filters narrow only requests and deliveries'}
            </p>
            <Notices report={report} noun={noun} />
          </>
        }
        summary={<Cards report={report} />}
        charts={
          report.byItem.length > 0 && (
            <div className={`grid gap-4 print:hidden ${anyOut ? 'lg:grid-cols-2' : ''}`}>
              <HorizontalBarChartCard
                title="Received by item"
                data={report.byItem.map((i) => ({ name: i.item, value: i.suppliedKg }))}
                valueFmt={formatKg}
                tickFormat={kgTick}
                onBarClick={(d) => setView({ item: d.name })}
              />
              {anyOut && (
                <HorizontalBarChartCard
                  title="Delivered to estates by item"
                  data={report.byItem.map((i) => ({ name: i.item, value: i.deliveredKg, meta: `${formatKg(i.adHocKg)} issued without a request` }))}
                  valueFmt={formatKg}
                  tickFormat={kgTick}
                  onBarClick={(d) => setView({ item: d.name })}
                />
              )}
            </div>
          )
        }
        table={
          <div className="scroll-mt-20">
            <Tabs tabs={TABS} active={view.tab} onChange={(t) => setView({ tab: t as SupplyTab })} className="mb-3 print:hidden" />
            <TabTable report={report} tab={view.tab} printing={printing} />
          </div>
        }
      />
    </div>
  )
}

/* ── Notices: what the numbers can and cannot say ── */

function Note({ tone, children }: { tone: 'info' | 'warning'; children: ReactNode }) {
  const Icon = tone === 'warning' ? AlertTriangle : Info
  return (
    <p
      className={
        tone === 'warning'
          ? 'flex items-start gap-2 rounded-[var(--radius-md)] border border-warning-fg/25 bg-warning-bg px-3 py-2 text-sm text-warning-fg'
          : 'flex items-start gap-2 rounded-[var(--radius-md)] border border-border bg-surface-sunken px-3 py-2 text-sm text-text'
      }
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  )
}

function Notices({ report, noun }: { report: SupplyReport; noun: string }) {
  // "fertilizer" is uncountable, "beneficiary items" plural
  const was = noun === 'fertilizer' ? 'was' : 'were'
  const t = report.totals
  return (
    <>
      {report.kind === 'beneficiary' && !report.everDistributed ? (
        <Note tone="info">{NO_BENEFICIARY_DISTRIBUTION}</Note>
      ) : (
        report.noDistribution && <Note tone="info">No {noun} {was} delivered, issued or written off in this period.</Note>
      )}
      {t.workedOutKg > 0 && (
        <Note tone="warning">
          {formatKg(t.workedOutKg)} received is worked out: those batches were registered before receipts were recorded, so their
          starting kg is today's kg + what went out + what was written off − what came back. They are marked "Worked out".
          A worked-out kg can be wrong if the batch was corrected by hand before movements were recorded.
        </Note>
      )}
      {t.unknownBatches > 0 && (
        <Note tone="warning">
          {t.unknownBatches} {t.unknownBatches === 1 ? 'batch has' : 'batches have'} no knowable starting kg (the ledger doesn't add
          up), so {t.unknownBatches === 1 ? 'it is' : 'they are'} listed as "Unknown" and add nothing to the total.
        </Note>
      )}
      {t.undatedDeliveredKg > 0 && (
        <Note tone="info">
          {formatKg(t.undatedDeliveredKg)} shown as delivered on older requests has no delivery or handover date, so it is in no
          period.
        </Note>
      )}
    </>
  )
}

/* ── Cards ── */

function Cards({ report }: { report: SupplyReport }) {
  const t = report.totals
  return (
    <>
      <SummaryCard
        icon={<PackageCheck className="size-4" />}
        label="Stock received"
        value={formatKg(t.suppliedKg)}
        note={
          <p className="tabular">
            {t.workedOutKg > 0 ? `of which ${formatKg(t.workedOutKg)} worked out` : 'all from recorded receipts'}
            {t.unknownBatches > 0 && ` · ${t.unknownBatches} unknown`}
          </p>
        }
        rule={`Each batch's recorded receipts (Register batch and Record incoming) dated in the period. A batch registered before receipts were recorded counts once, on its received date, as today's kg + what went out + written off − returned ("worked out"); if that isn't a positive number it is "unknown" and adds nothing. A return to the factory is never a receipt.`}
      />
      <SummaryCard
        icon={<Truck className="size-4" />}
        label="Delivered to estates"
        value={formatKg(t.deliveredKg)}
        note={
          <>
            <p className="tabular">
              {formatNumber(t.deliveries)} {t.deliveries === 1 ? 'delivery' : 'deliveries'} · charged {formatCurrency(t.valueRs)}
            </p>
            <p className="tabular text-text-muted">
              {formatKg(t.issuedToAgentsKg)} handed to agents · {formatKg(t.adHocKg)} issued without a request
            </p>
          </>
        }
        rule="Delivered and part-delivered kg recorded by the agents on a day in the period, as on the request pages. Requests that show kg delivered with no delivery recorded (older data) count on the day they were handed to the agent. Charged = delivered kg × each request's fixed price."
      />
      <SummaryCard
        icon={<PackageMinus className="size-4" />}
        label="Written off"
        value={formatKg(t.writtenOffKg)}
        note={<p className="tabular">{formatKg(t.returnedKg)} returned to the factory</p>}
        rule="Write-offs recorded in Fertilizer → Stock in the period (expired, damaged or lost stock). Returned = stock an agent brought back for a request; it is still committed to that request."
      />
      <SummaryCard
        icon={<ClipboardList className="size-4" />}
        label="Requests"
        value={formatNumber(t.requests)}
        note={
          <p className="tabular">
            {formatKg(t.requestedKg)} asked · {formatKg(t.approvedKg)} approved
          </p>
        }
        rule="Requests made in the period that the factory sees (an estate manager's request counts once the owner approves it), with the requested and approved kg the request pages show."
      />
    </>
  )
}

/* ── Tables ── */

const num = <T,>(key: string, header: string, get: (r: T) => number | null | undefined, fmt: (v: number) => string = formatKg): Column<T> => ({
  key,
  header,
  align: 'right',
  sortable: true,
  className: 'whitespace-nowrap',
  sortValue: (r) => get(r) ?? -1,
  render: (r) => {
    const v = get(r)
    return v === null || v === undefined ? '—' : fmt(v)
  },
})

const ITEM_COLUMNS: Column<SupplyItemRow>[] = [
  {
    key: 'item',
    header: 'Item',
    minWidth: 160,
    sortable: true,
    sortValue: (r) => r.item,
    render: (r) => (
      <div>
        <p className="font-medium text-text">{r.item}</p>
        {r.category && <p className="text-xs text-text-muted">{r.category}</p>}
      </div>
    ),
  },
  num('suppliedKg', 'Received', (r) => r.suppliedKg),
  num('deliveredKg', 'Delivered', (r) => r.deliveredKg),
  num('adHocKg', 'Issued, no request', (r) => r.adHocKg),
  num('writtenOffKg', 'Written off', (r) => r.writtenOffKg),
  num('requestedKg', 'Requested', (r) => r.requestedKg),
  num('approvedKg', 'Approved', (r) => r.approvedKg),
  num('onHand', 'On hand today', (r) => r.today?.onHand),
  num('committed', 'Committed today', (r) => r.today?.committed),
  num('available', 'Available today', (r) => r.today?.available),
]

const ESTATE_COLUMNS: Column<SupplyEstateRow>[] = [
  {
    key: 'estateName',
    header: 'Estate',
    minWidth: 200,
    sortable: true,
    sortValue: (r) => r.estateName,
    render: (r) => (
      <div>
        <p className="font-medium text-text">{r.estateName}</p>
        {r.routeName && <p className="text-xs text-text-muted">{r.routeName}</p>}
      </div>
    ),
  },
  num('requests', 'Requests', (r) => r.requests, formatNumber),
  num('requestedKg', 'Requested', (r) => r.requestedKg),
  num('approvedKg', 'Approved', (r) => r.approvedKg),
  num('deliveredKg', 'Delivered', (r) => r.deliveredKg),
  num('adHocKg', 'Issued, no request', (r) => r.adHocKg),
  num('valueRs', 'Charged', (r) => r.valueRs, formatCurrency),
]

const RECEIPT_COLUMNS: Column<SupplyReceiptRow>[] = [
  { key: 'date', header: 'Date', sortable: true, className: 'whitespace-nowrap', sortValue: (r) => r.date, render: (r) => formatDate(r.date) },
  {
    key: 'batchRef',
    header: 'Batch',
    sortable: true,
    className: 'whitespace-nowrap',
    sortValue: (r) => r.batchRef,
    render: (r) => (
      <div>
        <p className="font-medium text-text">{r.batchRef}</p>
        {r.lotNumber && <p className="text-xs text-text-muted">Lot {r.lotNumber}</p>}
      </div>
    ),
  },
  { key: 'item', header: 'Item', minWidth: 140, sortable: true, sortValue: (r) => r.item },
  { key: 'supplier', minWidth: 160, header: 'Supplier', render: (r) => r.supplier ?? '—' },
  num('kg', 'Received', (r) => r.kg),
  {
    key: 'source',
    header: 'Source',
    sortable: true,
    sortValue: (r) => r.source,
    render: (r) => <StatusBadge tone={SOURCE_TONE[r.source]}>{SOURCE_LABEL[r.source]}</StatusBadge>,
  },
]

const DELIVERY_COLUMNS: Column<SupplyDeliveryRow>[] = [
  { key: 'date', header: 'Date', sortable: true, className: 'whitespace-nowrap', sortValue: (r) => r.date, render: (r) => formatDate(r.date) },
  {
    key: 'requestRef',
    header: 'Request',
    sortable: true,
    className: 'whitespace-nowrap',
    sortValue: (r) => r.requestRef,
    render: (r) => (
      <div>
        <p className="font-medium text-text">{r.requestRef}</p>
        {r.source === 'request' && <p className="text-xs text-text-muted">No delivery recorded</p>}
      </div>
    ),
  },
  {
    key: 'estateName',
    header: 'Estate',
    minWidth: 180,
    sortable: true,
    sortValue: (r) => r.estateName,
    render: (r) => (
      <div>
        <p className="text-text">{r.estateName}</p>
        {r.routeName && <p className="text-xs text-text-muted">{r.routeName}</p>}
      </div>
    ),
  },
  { key: 'item', header: 'Item', sortable: true, sortValue: (r) => r.item },
  num('kg', 'Delivered', (r) => r.kg),
  {
    key: 'outcome',
    header: 'Outcome',
    render: (r) => <StatusBadge tone={r.outcome === 'delivered' ? 'success' : 'warning'}>{r.outcome === 'delivered' ? 'Delivered' : 'Part delivered'}</StatusBadge>,
  },
  { key: 'agentName', header: 'Agent', render: (r) => r.agentName ?? '—' },
  num('valueRs', 'Charged', (r) => r.valueRs, formatCurrency),
]

function TabTable({ report, tab, printing }: { report: SupplyReport; tab: SupplyTab; printing: boolean }) {
  const pageSize = (n: number) => (printing ? Math.max(1, n) : 15)
  if (tab === 'estate') {
    return report.byEstate.length === 0 ? (
      <EmptyState title="No estate activity" description="No requests or deliveries for an estate in this period with these filters." />
    ) : (
      <DataTable key="estate" columns={ESTATE_COLUMNS} rows={report.byEstate} rowKey={(r) => String(r.estateId)} pageSize={pageSize(report.byEstate.length)} stickyFirstColumn defaultSort={{ key: 'deliveredKg', direction: 'desc' }} />
    )
  }
  if (tab === 'receipts') {
    return report.receipts.length === 0 ? (
      <EmptyState title="No stock received" description="No batch was received in this period." />
    ) : (
      <DataTable key="receipts" columns={RECEIPT_COLUMNS} rows={report.receipts} rowKey={(r) => String(report.receipts.indexOf(r))} pageSize={pageSize(report.receipts.length)} />
    )
  }
  if (tab === 'deliveries') {
    return report.deliveries.length === 0 ? (
      <EmptyState title="No deliveries" description="Nothing was delivered to an estate in this period with these filters." />
    ) : (
      <DataTable key="deliveries" columns={DELIVERY_COLUMNS} rows={report.deliveries} rowKey={(r) => String(report.deliveries.indexOf(r))} pageSize={pageSize(report.deliveries.length)} />
    )
  }
  return report.byItem.length === 0 ? (
    <EmptyState title="No items" description="No stock or requests of this kind yet." />
  ) : (
    <DataTable key="item" columns={ITEM_COLUMNS} rows={report.byItem} rowKey={(r) => r.item} pageSize={pageSize(report.byItem.length)} stickyFirstColumn />
  )
}
