import { useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Inbox, Loader2, Search } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { DataTable, type Column } from '@/components/data/DataTable'
import { EmptyState } from '@/components/data/EmptyState'
import { ErrorState } from '@/components/data/ErrorState'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { Tabs } from '@/components/ui/Tabs'
import { Toggle } from '@/components/ui/Toggle'
import { useAuth } from '@/context/AuthContext'
import { cn } from '@/lib/cn'
import { formatDate } from '@/lib/format'
import * as membershipService from '@/services/estate-memberships'
import { MembershipPanel } from './MembershipPanel'
import {
  MEMBERSHIP_TONE,
  QUEUE_TABS,
  queueParams,
  queueRows,
  readQueueFilters,
  tabCounts,
  type QueueFilters,
} from './membership-filters'
import type { MembershipRequestRow } from './types'

/*
  Estate Requests (Multi-Factory-Addendum §4): estates asking to supply THIS factory. Pending
  first, oldest first; an Officer or Manager (`estateMemberships` approve) approves with a route,
  supplier number and payout, or rejects with a reason; the Administrator views (a separated
  duty). The filters and the open request live in the URL, so the dashboard's "estate requests
  waiting" and the audit log's links land on the right rows.
*/
export function MembershipQueuePage() {
  const { can } = useAuth()
  const canDecide = can('estateMemberships', 'approve')
  const [searchParams, setSearchParams] = useSearchParams()
  const filters = readQueueFilters(searchParams)
  const setFilters = (patch: Partial<QueueFilters>) =>
    setSearchParams(queueParams({ ...filters, ...patch }), { replace: true })

  const { data, isPending, isError, refetch } = useQuery({
    queryKey: ['estate-memberships', 'list'],
    queryFn: membershipService.listMemberships,
  })
  // the factory's routes and next number, read once for every decision on the page
  const { data: options } = useQuery({
    queryKey: ['estate-memberships', 'approval-options'],
    queryFn: membershipService.getApprovalOptions,
    enabled: canDecide,
  })

  const rows = useMemo(() => queueRows(data ?? [], filters), [data, filters])
  const counts = useMemo(() => tabCounts(data ?? []), [data])

  if (isPending) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="size-6 animate-spin text-text-muted" aria-hidden />
      </div>
    )
  }
  if (isError || !data) {
    return (
      <ErrorState
        title="Couldn't load estate requests"
        description="Something went wrong fetching this factory's join requests."
        onRetry={() => void refetch()}
      />
    )
  }

  const columns: Column<MembershipRequestRow>[] = [
    {
      key: 'estate',
      header: 'Estate',
      render: (r) => (
        <div className="min-w-0">
          <p className="font-medium text-text">{r.estateName}</p>
          <p className="id text-xs text-text-muted">{r.estateId}</p>
        </div>
      ),
    },
    {
      key: 'owner',
      header: 'Owner',
      render: (r) => (
        <div>
          <p className="text-text">{r.ownerName || '—'}</p>
          <p className="text-xs tabular-nums text-text-muted">{r.ownerPhone}</p>
        </div>
      ),
    },
    {
      key: 'location',
      header: 'Location',
      render: (r) => (
        <div>
          <p className="text-text">{r.location || '—'}</p>
          <p className="text-xs tabular-nums text-text-muted">
            {r.areaAcres !== null ? `${r.areaAcres} acres` : 'Area not given'}
          </p>
        </div>
      ),
    },
    {
      key: 'asked',
      header: 'Asked on',
      render: (r) => <span className="whitespace-nowrap tabular-nums">{formatDate(r.requestedAt)}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => (
        <div className="flex flex-col items-start gap-1">
          <StatusBadge tone={MEMBERSHIP_TONE[r.status]}>{r.statusLabel}</StatusBadge>
          <StatusNote r={r} />
        </div>
      ),
    },
  ]

  const open = filters.request
  return (
    <div>
      <PageHeader
        title="Estate Requests"
        breadcrumb={[
          { label: 'Home', to: '/dashboard' },
          { label: 'Estate Owners', to: '/estates' },
          { label: 'Requests' },
        ]}
        description={
          canDecide
            ? 'Estates asking to supply this factory. Approve with a route, supplier number and payout, or reject with a reason.'
            : 'Estates asking to supply this factory, and what was decided. Officers and Managers decide them.'
        }
      />

      <Tabs
        tabs={QUEUE_TABS.map((t) => ({ id: t.id, label: `${t.label} (${counts[t.id]})` }))}
        active={filters.tab}
        onChange={(t) => setFilters({ tab: t as QueueFilters['tab'], waitingOnly: false })}
        className="mb-4"
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="w-full sm:w-80">
          <Input
            aria-label="Search requests"
            placeholder="Search estate, number, owner or phone…"
            leadingIcon={<Search className="size-4" />}
            value={filters.search}
            onChange={(e) => setFilters({ search: e.target.value })}
          />
        </div>
        {filters.tab === 'rejected' && (
          <Toggle
            id="waiting-only"
            checked={filters.waitingOnly}
            onChange={(v) => setFilters({ waitingOnly: v })}
            label="Still waiting only"
          />
        )}
        {filters.search && (
          <Button size="sm" variant="ghost" onClick={() => setFilters({ search: '' })}>
            Clear search
          </Button>
        )}
      </div>

      <div className={cn('relative grid gap-4', open !== null && 'max-md:pb-[60dvh] 2xl:grid-cols-[minmax(0,1fr)_380px]')}>
        <div className="min-w-0">
          <DataTable
            columns={columns}
            rows={rows}
            rowKey={(r) => String(r.id)}
            onRowClick={(r) => setFilters({ request: r.id })}
            highlightRowKey={open !== null ? String(open) : undefined}
            emptyState={
              <EmptyState
                icon={<Inbox className="size-6" strokeWidth={1.5} />}
                title={filters.tab === 'pending' && !filters.search ? 'No estates waiting' : 'Nothing here'}
                description={
                  filters.tab === 'pending' && !filters.search
                    ? 'When an owner asks to supply this factory from the app, the request appears here.'
                    : 'No requests match this view.'
                }
              />
            }
            actions={(r) => (
              <Button size="sm" variant="secondary" onClick={() => setFilters({ request: r.id })}>
                {canDecide && r.status === 'pending' ? 'Review' : 'View'}
              </Button>
            )}
          />
        </div>
        {open !== null && (
          <MembershipPanel
            key={open}
            requestId={open}
            canDecide={canDecide}
            options={options}
            onClose={() => setFilters({ request: null })}
          />
        )}
      </div>
    </div>
  )
}

function StatusNote({ r }: { r: MembershipRequestRow }) {
  const text =
    r.status === 'approved' || r.status === 'suspended'
      ? [r.supplierNo && `Supplier ${r.supplierNo}`, r.routeName].filter(Boolean).join(' · ')
      : r.status === 'rejected'
        ? r.waiting && r.reapplyAfter
          ? `Can ask again ${formatDate(r.reapplyAfter)}`
          : 'Can ask again now'
        : r.status === 'pending'
          ? null
          : r.decidedAt && `Since ${formatDate(r.decidedAt)}`
  if (!text) return null
  return <span className="text-xs text-text-muted">{text}</span>
}
