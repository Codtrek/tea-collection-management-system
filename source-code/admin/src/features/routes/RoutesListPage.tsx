import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Loader2, Plus, Waypoints } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { DataTable, type Column } from '@/components/data/DataTable'
import { EmptyState } from '@/components/data/EmptyState'
import { ErrorState } from '@/components/data/ErrorState'
import { Button, buttonClasses } from '@/components/ui/Button'
import { Select } from '@/components/ui/Select'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { useAuth } from '@/context/AuthContext'
import { formatDate } from '@/lib/format'
import { listRoutes } from '@/services/routes'
import { filterRoutes, routeAgents, type RouteListFilters } from './route-list'
import { formatDays, WEEK_ORDER, WEEKDAY_LONG } from './route-logic'
import type { RouteRow } from './types'

/*
  Routes list (Routes-Addendum §5). The factory's routes with their days, agent and stop count.
  Filters live in the URL. "New route" shows only with routes = Edit.
*/

export function NoEstatesBadge() {
  return (
    <span className="inline-flex items-center rounded-full border border-border px-2 py-0.5 text-xs text-text-muted">
      No estates yet
    </span>
  )
}

export function RouteAgentCell({ row }: { row: RouteRow }) {
  if (!row.agent && !row.nextAgent) return <span className="text-text-muted">No agent</span>
  return (
    <div className="flex flex-col">
      {row.agent ? <span>{row.agent.name}</span> : <span className="text-text-muted">No agent today</span>}
      {row.nextAgent && (
        <span className="text-xs text-text-muted">
          {row.nextAgent.name} from {formatDate(row.nextAgent.since)}
        </span>
      )}
    </div>
  )
}

const columns: Column<RouteRow>[] = [
  {
    key: 'code',
    header: 'Code',
    sortable: true,
    sortValue: (r) => r.code,
    render: (r) => <span className="font-medium text-text-heading">{r.code}</span>,
  },
  { key: 'name', header: 'Name', sortable: true, sortValue: (r) => r.name, minWidth: 160 },
  { key: 'days', header: 'Collection days', render: (r) => formatDays(r.weekdays) },
  { key: 'agent', header: 'Primary agent', render: (r) => <RouteAgentCell row={r} />, minWidth: 160 },
  {
    key: 'estates',
    header: 'Estates',
    align: 'right',
    sortable: true,
    sortValue: (r) => r.estateCount,
    render: (r) => (r.estateCount === 0 ? <NoEstatesBadge /> : <span className="tabular-nums">{r.estateCount}</span>),
  },
  {
    key: 'status',
    header: 'Status',
    render: (r) =>
      r.status === 'active' ? (
        <StatusBadge tone="success">Active</StatusBadge>
      ) : (
        <StatusBadge tone="neutral">Archived</StatusBadge>
      ),
  },
]

export interface RoutesListContentProps {
  rows: RouteRow[] | undefined
  isPending: boolean
  isError: boolean
  onRetry: () => void
  canEdit: boolean
  filters: RouteListFilters
  onFilter: (patch: Partial<RouteListFilters>) => void
  onOpen: (row: RouteRow) => void
}

/** The page body, without data fetching (so it can be rendered in tests). */
export function RoutesListContent({ rows, isPending, isError, onRetry, canEdit, filters, onFilter, onOpen }: RoutesListContentProps) {
  const header = (
    <PageHeader
      title="Routes"
      breadcrumb={[{ label: 'Home', to: '/dashboard' }, { label: 'Routes' }]}
      description="The factory’s collection routes: their days, stops in order, and primary agent."
      actions={
        canEdit ? (
          <Link to="/routes/new" className={buttonClasses({})}>
            <Plus className="size-4" /> New route
          </Link>
        ) : undefined
      }
    />
  )
  if (isPending) {
    return (
      <div>
        {header}
        <div className="flex items-center justify-center py-24" role="status" aria-label="Loading routes">
          <Loader2 className="size-6 animate-spin text-text-muted" aria-hidden />
        </div>
      </div>
    )
  }
  if (isError || !rows) {
    return (
      <div>
        {header}
        <ErrorState title="Couldn't load the routes" description="Something went wrong fetching the factory's routes." onRetry={onRetry} />
      </div>
    )
  }
  const shown = filterRoutes(rows, filters)
  const agents = routeAgents(rows)
  const filtered = filters.status !== 'all' || filters.agentId !== null || filters.weekday !== null
  return (
    <div>
      {header}
      <div className="mb-4 grid gap-3 sm:grid-cols-3 xl:grid-cols-[180px_240px_180px]">
        <Select
          aria-label="Status"
          value={filters.status}
          onChange={(e) => onFilter({ status: e.target.value as RouteListFilters['status'] })}
          options={[
            { value: 'active', label: 'Active routes' },
            { value: 'archived', label: 'Archived routes' },
            { value: 'all', label: 'All routes' },
          ]}
        />
        <Select
          aria-label="Agent"
          placeholder="All agents"
          value={filters.agentId === null ? '' : String(filters.agentId)}
          onChange={(e) => onFilter({ agentId: e.target.value ? Number(e.target.value) : null })}
          options={agents.map((a) => ({ value: String(a.agentId), label: a.name }))}
        />
        <Select
          aria-label="Collection day"
          placeholder="Any day"
          value={filters.weekday === null ? '' : String(filters.weekday)}
          onChange={(e) => onFilter({ weekday: e.target.value ? Number(e.target.value) : null })}
          options={WEEK_ORDER.map((d) => ({ value: String(d), label: WEEKDAY_LONG[d] }))}
        />
      </div>
      <DataTable
        columns={columns}
        rows={shown}
        rowKey={(r) => String(r.id)}
        onRowClick={onOpen}
        defaultSort={{ key: 'code', direction: 'asc' }}
        emptyState={
          rows.length === 0 ? (
            <EmptyState
              icon={<Waypoints className="size-6" />}
              title="No routes yet"
              description={canEdit ? 'Create the first route, then add its estates in order.' : 'No routes have been set up for this factory.'}
              action={
                canEdit ? (
                  <Link to="/routes/new" className={buttonClasses({})}>
                    <Plus className="size-4" /> New route
                  </Link>
                ) : undefined
              }
            />
          ) : (
            <EmptyState
              icon={<Waypoints className="size-6" />}
              title="No routes match"
              description="No route matches these filters."
              action={
                filtered ? (
                  <Button variant="secondary" onClick={() => onFilter({ status: 'all', agentId: null, weekday: null })}>
                    Clear filters
                  </Button>
                ) : undefined
              }
            />
          )
        }
      />
    </div>
  )
}

export function RoutesListPage() {
  const navigate = useNavigate()
  const { can } = useAuth()
  const [params, setParams] = useSearchParams()
  const filters = filtersFromParams(params)
  const { data, isPending, isError, refetch } = useQuery({ queryKey: ['routes', 'list'], queryFn: () => listRoutes() })

  const onFilter = (patch: Partial<RouteListFilters>) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        const f = { ...filtersFromParams(prev), ...patch }
        if (f.status === 'active') next.delete('status')
        else next.set('status', f.status)
        if (f.agentId === null) next.delete('agent')
        else next.set('agent', String(f.agentId))
        if (f.weekday === null) next.delete('day')
        else next.set('day', String(f.weekday))
        return next
      },
      { replace: true },
    )

  return (
    <RoutesListContent
      rows={data}
      isPending={isPending}
      isError={isError}
      onRetry={() => void refetch()}
      canEdit={can('routes', 'edit')}
      filters={filters}
      onFilter={onFilter}
      onOpen={(r) => navigate(`/routes/${r.id}`)}
    />
  )
}

function filtersFromParams(p: URLSearchParams): RouteListFilters {
  const status = p.get('status')
  const agent = Number(p.get('agent'))
  const day = p.get('day')
  return {
    status: status === 'archived' || status === 'all' ? status : 'active',
    agentId: Number.isInteger(agent) && agent > 0 ? agent : null,
    weekday: day !== null && /^[0-6]$/.test(day) ? Number(day) : null,
  }
}
