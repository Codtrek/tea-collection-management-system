import { useMemo } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Eye, Loader2, MessageSquareWarning } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { DataTable, RowAction, type Column } from '@/components/data/DataTable'
import { EmptyState } from '@/components/data/EmptyState'
import { ErrorState } from '@/components/data/ErrorState'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Select } from '@/components/ui/Select'
import { useAuth } from '@/context/AuthContext'
import * as complaintsService from '@/services/complaints'
import { formatDate, formatWeight } from '@/lib/format'
import {
  KIND_LABEL,
  STATUS_FILTERS,
  STATUS_LABEL,
  STATUS_TONE,
  complaintParams,
  complaintQuery,
  readComplaintFilters,
  signedKg,
  visibleKinds,
  type ComplaintFilters,
} from './complaint-view'
import { complaintEstate, type ComplaintRow } from './types'

/*
  Complaints (#208): every weight and fertilizer complaint of this factory that the user may see,
  newest first. Each kind follows its own module: Collections for weight, Fertilizer for fertilizer.
*/
export function ComplaintListPage() {
  const navigate = useNavigate()
  const { can } = useAuth()
  const kinds = visibleKinds(can)
  const both = kinds.length > 1
  const [searchParams, setSearchParams] = useSearchParams()
  const read = readComplaintFilters(searchParams)
  // a kind the user can't see is never asked for
  const filters = read.type && !kinds.includes(read.type) ? { ...read, type: '' as const } : read
  const setFilters = (patch: Partial<ComplaintFilters>) =>
    setSearchParams(complaintParams({ ...filters, ...patch }), { replace: true })
  const query = complaintQuery(filters)

  const { data, isPending, isError, refetch } = useQuery({
    queryKey: ['complaints', query],
    queryFn: () => complaintsService.list(query),
  })
  // the estate filter offers every estate that has had a complaint
  const { data: everything } = useQuery({ queryKey: ['complaints', {}], queryFn: () => complaintsService.list() })
  const estates = useMemo(() => {
    const seen = new Map<number, string>()
    for (const c of everything ?? []) {
      const e = complaintEstate(c)
      if (e.id !== null) seen.set(e.id, e.name)
    }
    return [...seen].sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => ({ value: String(id), label: name }))
  }, [everything])

  const filtered = filters.type !== '' || filters.estateId !== '' || filters.from !== '' || filters.to !== '' || filters.status !== 'unresolved'

  const columns: Column<ComplaintRow>[] = [
    {
      key: 'id',
      header: 'Complaint',
      render: (c) => (
        <div>
          <p className="id font-medium text-text">{c.id}</p>
          <p className="text-xs text-text-muted">
            {formatDate(c.raisedAt)} · {c.raisedBy === 'system' ? 'by grading' : c.raisedByName}
          </p>
        </div>
      ),
    },
    ...(both
      ? [
          {
            key: 'kind',
            header: 'Type',
            render: (c: ComplaintRow) => <span className="text-text">{KIND_LABEL[c.kind]}</span>,
          },
        ]
      : []),
    {
      key: 'subject',
      header: 'About',
      render: (c) =>
        c.kind === 'weight' ? (
          <div>
            <p className="text-text">{c.delivery.estateName}</p>
            <p className="id text-xs text-text-muted">
              {c.delivery.id} · {formatDate(c.delivery.date)}
            </p>
          </div>
        ) : (
          <div>
            <p className="text-text">{c.estate.name}</p>
            <p className="text-xs text-text-muted">
              <span className="id">{c.request.id}</span> · {c.request.item}
              {c.request.deliveredOn ? ` · ${formatDate(c.request.deliveredOn)}` : ''}
            </p>
          </div>
        ),
    },
    {
      key: 'weights',
      header: 'Weight',
      align: 'right',
      render: (c) =>
        c.kind === 'weight' ? (
          <div className="tabular">
            <p>
              {formatWeight(c.estateKg)} → {formatWeight(c.factoryKg)}
            </p>
            <p className="text-xs text-text-muted">
              {signedKg(c.diffKg)}
              {c.diffPct !== null ? ` · ${c.diffPct}%` : ''}
            </p>
          </div>
        ) : (
          <div className="tabular">
            <p>{formatWeight(c.request.deliveredKg)}</p>
            <p className="text-xs text-text-muted">delivered</p>
          </div>
        ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (c) => <StatusBadge tone={STATUS_TONE[c.status]}>{STATUS_LABEL[c.status]}</StatusBadge>,
    },
  ]

  return (
    <div>
      <PageHeader
        title={both ? 'Complaints' : `${KIND_LABEL[kinds[0] ?? 'weight']} Complaints`}
        breadcrumb={[{ label: 'Home', to: '/dashboard' }, { label: 'Complaints' }]}
      />

      <div
        className={
          both
            ? 'mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[150px_170px_1fr_160px_160px]'
            : 'mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[170px_1fr_160px_160px]'
        }
      >
        {both && (
          <Select
            label="Type"
            placeholder="All types"
            value={filters.type}
            onChange={(e) => setFilters({ type: e.target.value as ComplaintFilters['type'] })}
            options={kinds.map((k) => ({ value: k, label: KIND_LABEL[k] }))}
          />
        )}
        <Select
          label="Status"
          value={filters.status}
          onChange={(e) => setFilters({ status: e.target.value })}
          options={STATUS_FILTERS.map((f) => ({ value: f.value, label: f.label }))}
        />
        <Select
          label="Estate"
          placeholder="All estates"
          value={filters.estateId}
          onChange={(e) => setFilters({ estateId: e.target.value })}
          options={estates}
        />
        <Input label="Raised from" type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => setFilters({ from: e.target.value })} />
        <Input label="Raised to" type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => setFilters({ to: e.target.value })} />
      </div>

      {filtered && (
        <div className="mb-3 flex items-center gap-2 text-sm">
          <span className="tabular text-text-muted">{data ? `${data.length} shown` : ''}</span>
          <Button size="sm" variant="ghost" onClick={() => setSearchParams(new URLSearchParams(), { replace: true })}>
            Clear filters
          </Button>
        </div>
      )}

      {isPending ? (
        <div className="flex items-center justify-center rounded-[var(--radius-lg)] border border-border bg-surface py-16">
          <Loader2 className="size-6 animate-spin text-text-muted" aria-hidden />
        </div>
      ) : isError ? (
        <ErrorState onRetry={() => void refetch()} />
      ) : (
        <DataTable
          columns={columns}
          rows={data}
          rowKey={(c) => c.id}
          onRowClick={(c) => navigate(`/collections/complaints/${c.id}`)}
          emptyState={
            <EmptyState
              icon={<MessageSquareWarning className="size-6" strokeWidth={1.5} />}
              title={filtered ? 'No complaints match these filters' : 'No open complaints'}
              description={
                filtered
                  ? 'Change or clear the filters to see more.'
                  : kinds.includes('fertilizer')
                    ? 'Grading raises a weight complaint when the weights differ by more than the tolerance. Estate owners raise them from the app, for a delivery or a fertilizer request.'
                    : 'Grading raises one when the factory and estate weights differ by more than the tolerance; staff and estate owners can raise one for a delivery.'
              }
            />
          }
          actions={(c) => (
            <RowAction icon={<Eye className="size-4" />} label="View" onClick={() => navigate(`/collections/complaints/${c.id}`)} />
          )}
        />
      )}
    </div>
  )
}
