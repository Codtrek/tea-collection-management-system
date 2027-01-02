import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { FileDown, Loader2, TrendingUp, Scale } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { AreaChartCard, DonutChartCard } from '@/components/charts/ChartCard'
import { GRADE_NORMAL, GRADE_SUPER } from '@/components/charts/palette'
import { StatCard } from '@/components/data/StatCard'
import { ErrorState } from '@/components/data/ErrorState'
import { Combobox } from '@/components/ui/Combobox'
import { Button } from '@/components/ui/Button'
import * as estatesService from '@/services/estates'
import { formatCompact, formatCurrency, formatPercent, formatWeight } from '@/lib/format'
import { downloadCsv } from '@/lib/csv'
import { factoryToday } from '@/features/dispatch/status'
import { analyticsCsv, analyticsFilename } from './analytics-csv'

/*
  EST-09 — per-estate revenue & quality analytics vs the factory average, now
  server-computed (GET /estates/:id/analytics) instead of the old hardcoded
  REVENUE_TREND/GRADE_SPLIT/FACTORY_AVG_* constants. `EstateAnalyticsBody` is
  the reusable chart body — EstateDetailPage's Analytics tab (addendum §9)
  renders it pre-scoped to the current owner, no estate picker, same
  component, no duplication.
*/

export function EstateAnalyticsBody({ estateId }: { estateId: string }) {
  const { data: analytics, isPending, isError, refetch } = useQuery({
    queryKey: ['estates', estateId, 'analytics'],
    queryFn: () => estatesService.getEstateAnalytics(estateId),
  })

  if (isPending) {
    return (
      <div className="flex items-center justify-center py-16">
        <Loader2 className="size-6 animate-spin text-text-muted" aria-hidden />
      </div>
    )
  }

  if (isError || !analytics) {
    return <ErrorState title="Couldn't load analytics" onRetry={() => void refetch()} />
  }

  const latestRevenue = analytics.revenueTrend[analytics.revenueTrend.length - 1]?.revenue ?? 0

  return (
    <>
      {/* two across on a tablet (the comparison card takes the full row), three from 1024 px: no wrapped figures */}
      <div className="mb-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <StatCard label="Revenue (latest period)" value={latestRevenue} format={formatCurrency} icon={<TrendingUp className="size-4" />} />
        <div className="rounded-[var(--radius-lg)] bg-surface p-5 shadow-[var(--shadow-1)]">
          <p className="flex items-center gap-2 text-[13px] font-medium text-text-muted">
            <Scale className="size-4" aria-hidden /> Lifetime average
          </p>
          <p className="tabular mt-3 text-[34px] font-semibold leading-none tracking-tight text-text-heading">
            {formatWeight(analytics.avgMonthlyKg)}
          </p>
          <p className="mt-2 text-xs text-text-muted">Per month with deliveries, since the first one</p>
        </div>
        <div className="rounded-[var(--radius-lg)] bg-surface p-5 shadow-[var(--shadow-1)] sm:col-span-2 lg:col-span-1">
          <p className="text-[13px] font-medium text-text-muted">Last 6 months vs factory average</p>
          <p className="tabular mt-3 text-[34px] font-semibold leading-none tracking-tight text-text-heading">
            {analytics.deliveredVsAvgPct === null ? '—' : formatPercent(analytics.deliveredVsAvgPct, true)}
          </p>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs text-text-muted" data-testid="vs-factory">
            <dt>This estate</dt>
            <dd className="tabular whitespace-nowrap text-right">{formatWeight(analytics.last6MonthlyKg)}/month</dd>
            <dt>Factory average</dt>
            <dd className="tabular whitespace-nowrap text-right">{formatWeight(analytics.factoryAvgMonthlyKg)}/month</dd>
            <dt>Super share, factory</dt>
            <dd className="tabular whitespace-nowrap text-right">{analytics.factoryAvgSuperPct}%</dd>
          </dl>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
        <AreaChartCard
          title={`Revenue trend — ${analytics.estateName}`}
          data={analytics.revenueTrend}
          xKey="month"
          yKey="revenue"
          valueFmt={formatCurrency}
          // compact ticks ("30.0K"): the axis widens to fit them, so no label is cut off (#288, #11)
          yTickFormat={formatCompact}
        />
        <DonutChartCard
          title="Grade distribution"
          centerLabel={`Super ${analytics.gradeSplit.superPct}%`}
          valueFmt={(v) => `${v}%`}
          data={[
            { name: `Super ${analytics.gradeSplit.superPct}%`, value: analytics.gradeSplit.superPct, color: GRADE_SUPER },
            { name: `Normal ${100 - analytics.gradeSplit.superPct}%`, value: 100 - analytics.gradeSplit.superPct, color: GRADE_NORMAL },
          ]}
        />
      </div>
    </>
  )
}

export function EstateAnalyticsPage() {
  const [estateId, setEstateId] = useState<string | undefined>(undefined)

  const { data: estates } = useQuery({ queryKey: ['estates'], queryFn: estatesService.list })
  const selected = estateId ?? estates?.[0]?.id
  // the same query (and cache) the body below shows, so the file is exactly what's on screen
  const { data: analytics } = useQuery({
    queryKey: ['estates', selected, 'analytics'],
    queryFn: () => estatesService.getEstateAnalytics(selected!),
    enabled: !!selected,
  })

  return (
    <div>
      <PageHeader
        title="Revenue & Quality Analytics"
        breadcrumb={[{ label: 'Home', to: '/dashboard' }, { label: 'Estate Owners', to: '/estates' }, { label: 'Analytics' }]}
        actions={
          <Button
            variant="secondary"
            disabled={!analytics}
            onClick={() => analytics && downloadCsv(analyticsFilename(analytics, factoryToday()), analyticsCsv(analytics))}
          >
            <FileDown className="size-4" /> Export
          </Button>
        }
      />

      <div className="mb-5 max-w-sm">
        <Combobox
          label="Estate"
          placeholder="Search estate, owner or EST- number…"
          noun="estates"
          items={[...(estates ?? [])].sort((a, b) => a.estateName.localeCompare(b.estateName))}
          value={selected ?? ''}
          onChange={(id) => id && setEstateId(id)}
          getKey={(e) => e.id}
          getLabel={(e) => `${e.estateName} — ${e.ownerName}`}
          getMeta={(e) => `${e.id} · ${e.route || 'No route'}`}
          clearable={false}
        />
      </div>

      {selected ? <EstateAnalyticsBody estateId={selected} /> : null}
    </div>
  )
}
