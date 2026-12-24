import { useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { Archive, CalendarClock, Loader2, Pencil, RotateCcw } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { DetailPageWithTabs } from '@/components/patterns/DetailPageWithTabs'
import { LightConfirmModal } from '@/components/patterns/LightConfirmModal'
import { DataTable, type Column } from '@/components/data/DataTable'
import { EmptyState } from '@/components/data/EmptyState'
import { ErrorState } from '@/components/data/ErrorState'
import { Button, buttonClasses } from '@/components/ui/Button'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { useToast } from '@/components/ui/Toast'
import { useAuth } from '@/context/AuthContext'
import { ApiError } from '@/lib/api'
import { formatDate, formatDateTime } from '@/lib/format'
import { cancelPendingChange, getRoute, getRouteChanges, getRouteMap, restoreRoute } from '@/services/routes'
import { ArchiveRouteModal } from './ArchiveRouteModal'
import { ASSIGNMENT_STATUS_LABEL, assignmentEnd, assignmentType } from './assignment-labels'
import { RouteMapPanel } from './RouteMapPanel'
import { formatDays } from './route-logic'
import type { RouteAssignment, RouteAuditEntry, RouteDetail, RouteStop } from './types'
import { NoLocation } from './NoLocation'

/*
  A route's page (Routes-Addendum §5): Overview, Map, Estates (in order), Agent history and
  Changes. Edit, archive and restore show only with routes = Edit.
*/

const TABS = ['overview', 'map', 'estates', 'agents', 'changes'] as const
type TabId = (typeof TABS)[number]

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-text-muted">{label}</dt>
      <dd className="mt-0.5 text-sm text-text-heading">{children}</dd>
    </div>
  )
}

/** `linkPeople`: agents' names open their employee profile (needs employees = View). */
export function RouteOverview({ route, linkPeople = false }: { route: RouteDetail; linkPeople?: boolean }) {
  return (
    <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <Field label="Code">{route.code}</Field>
      <Field label="Area">{route.area ?? <span className="text-text-muted">Not recorded</span>}</Field>
      <Field label="Collection days">{formatDays(route.weekdays)}</Field>
      <Field label="Primary agent">
        {route.agent ? (
          <>
            {linkPeople ? (
              <Link to={`/employees/${route.agent.employeeId}`} className="text-primary hover:underline">
                {route.agent.name}
              </Link>
            ) : (
              route.agent.name
            )}{' '}
            <span className="text-text-muted">since {formatDate(route.agent.since)}</span>
          </>
        ) : (
          <span className="text-text-muted">No agent</span>
        )}
        {route.nextAgent && (
          <span className="block text-xs text-text-muted">
            {route.nextAgent.name} takes over from {formatDate(route.nextAgent.since)}
          </span>
        )}
      </Field>
      <Field label="Cover today">
        {route.coverToday ? (
          <>
            {route.coverToday.name}
            {route.coverToday.status === 'PENDING' && <span className="text-text-muted"> (not accepted yet)</span>}
          </>
        ) : (
          <span className="text-text-muted">None</span>
        )}
      </Field>
      <Field label="Estates">
        <span className="tabular-nums">{route.estateCount}</span>
      </Field>
      {route.status === 'archived' && route.archivedAt && <Field label="Archived">{formatDate(route.archivedAt)}</Field>}
      <Field label="Created">{formatDate(route.createdAt)}</Field>
    </dl>
  )
}

const stopColumns = (canEditEstates: boolean): Column<RouteStop>[] => [
  { key: 'stopOrder', header: 'Stop', render: (s) => <span className="tabular-nums">{s.stopOrder}</span> },
  {
    key: 'name',
    header: 'Estate',
    minWidth: 180,
    render: (s) => (
      <Link to={`/estates/${s.estateNo}`} className="text-primary hover:underline">
        {s.name}
      </Link>
    ),
  },
  { key: 'estateNo', header: 'Estate no.' },
  { key: 'owner', header: 'Owner', render: (s) => s.ownerName ?? <span className="text-text-muted">Not recorded</span> },
  { key: 'location', header: 'Location', render: (s) => s.location || <span className="text-text-muted">Not recorded</span> },
  {
    key: 'pin',
    header: 'Map pin',
    render: (s) => (s.lat !== null && s.lng !== null ? 'Yes' : <NoLocation estateNo={s.estateNo} estateName={s.name} canEdit={canEditEstates} />),
  },
]

const historyColumns = (linkPeople: boolean): Column<RouteAssignment>[] => [
  {
    key: 'agent',
    header: 'Agent',
    minWidth: 160,
    render: (a) =>
      linkPeople && a.employeeId ? (
        <Link to={`/employees/${a.employeeId}`} className="text-primary hover:underline">
          {a.agentName}
        </Link>
      ) : (
        a.agentName
      ),
  },
  { key: 'type', header: 'As', render: (a) => assignmentType(a) },
  { key: 'from', header: 'From', render: (a) => formatDate(a.validFrom) },
  {
    key: 'to',
    header: 'To',
    render: (a) => {
      const end = assignmentEnd(a)
      return 'date' in end ? formatDate(end.date) : <span className="text-text-muted">{end.label}</span>
    },
  },
  { key: 'status', header: 'Status', render: (a) => ASSIGNMENT_STATUS_LABEL[a.status] },
  { key: 'by', header: 'By', render: (a) => a.createdBy },
  { key: 'reason', header: 'Reason', minWidth: 200, render: (a) => a.reason ?? <span className="text-text-muted">None given</span> },
]

const changeColumns: Column<RouteAuditEntry>[] = [
  { key: 'when', header: 'When', minWidth: 150, render: (e) => <span className="tabular-nums">{formatDateTime(e.timestamp)}</span> },
  { key: 'who', header: 'By', render: (e) => `${e.user} (${e.role})` },
  { key: 'action', header: 'Change', minWidth: 180, render: (e) => e.action },
  {
    key: 'details',
    header: 'Details',
    minWidth: 220,
    render: (e) => [e.record, e.details].filter(Boolean).join(' · ') || <span className="text-text-muted">None</span>,
  },
  { key: 'reason', header: 'Reason', minWidth: 180, render: (e) => e.reason ?? <span className="text-text-muted">None given</span> },
]

function ChangesTab({ routeId }: { routeId: number }) {
  const q = useQuery({ queryKey: ['routes', routeId, 'changes'], queryFn: () => getRouteChanges(routeId) })
  if (q.isPending) return <Loading label="Loading the changes" />
  if (q.isError) return <ErrorState title="Couldn't load the changes" onRetry={() => void q.refetch()} />
  return (
    <DataTable
      columns={changeColumns}
      rows={q.data}
      rowKey={(e) => e.id}
      valign="top"
      emptyState={<EmptyState title="No changes yet" description="Edits to this route will be listed here." />}
    />
  )
}

function MapTab({ route }: { route: RouteDetail }) {
  // refetched when the tab regains focus, so a pin set from a "No location" link shows at once
  const q = useQuery({ queryKey: ['routes', route.id, 'map'], queryFn: () => getRouteMap(route.id), staleTime: 0 })
  if (q.isPending) return <Loading label="Loading the map" />
  if (q.isError) return <ErrorState title="Couldn't load the map" onRetry={() => void q.refetch()} />
  const unplaced = route.stops.filter((s) => s.lat === null || s.lng === null)
  return (
    <div className="flex flex-col gap-3">
      <RouteMapPanel factory={q.data.factory} routeName={route.name} stops={route.stops} others={q.data.estates} height="h-[480px]" />
      {unplaced.length > 0 && (
        <p className="text-sm text-text-muted">
          Not on the map (no location): {unplaced.map((s) => `${s.stopOrder}. ${s.name}`).join(', ')}
        </p>
      )}
    </div>
  )
}

function Loading({ label }: { label: string }) {
  return (
    <div className="flex items-center justify-center py-16" role="status" aria-label={label}>
      <Loader2 className="size-6 animate-spin text-text-muted" aria-hidden />
    </div>
  )
}

export function RouteDetailPage() {
  const id = Number(useParams().id)
  const { can } = useAuth()
  const canEdit = can('routes', 'edit')
  const linkPeople = can('employees', 'view')
  const canEditEstates = can('estateOwners', 'edit')
  const qc = useQueryClient()
  const { toast } = useToast()
  const [params, setParams] = useSearchParams()
  const tab: TabId = TABS.find((t) => t === params.get('tab')) ?? 'overview'
  const [archiving, setArchiving] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const [cancelling, setCancelling] = useState(false)

  const route = useQuery({ queryKey: ['routes', id], queryFn: () => getRoute(id), enabled: Number.isInteger(id) && id > 0 })
  const restore = useMutation({
    mutationFn: () => restoreRoute(id),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['routes'] })
      toast(`${r.name} restored.`)
      setRestoring(false)
    },
  })
  const cancel = useMutation({
    mutationFn: () => cancelPendingChange(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['routes'] })
      toast('Scheduled stop change cancelled.')
      setCancelling(false)
    },
  })

  const crumbs = (name?: string) => [
    { label: 'Home', to: '/dashboard' },
    { label: 'Routes', to: '/routes' },
    { label: name ?? 'Route' },
  ]
  if (route.isPending) {
    return (
      <div>
        <PageHeader title="Route" breadcrumb={crumbs()} />
        <Loading label="Loading the route" />
      </div>
    )
  }
  if (route.isError) {
    const notFound = route.error instanceof ApiError && route.error.status === 404
    return (
      <div>
        <PageHeader title="Route" breadcrumb={crumbs()} />
        <ErrorState
          title={notFound ? 'No such route' : "Couldn't load the route"}
          description={notFound ? 'This route does not exist in your factory.' : 'Something went wrong fetching the route.'}
          onRetry={notFound ? undefined : () => void route.refetch()}
        />
      </div>
    )
  }
  const r = route.data
  const active = r.status === 'active'

  return (
    <div>
      <PageHeader
        title={r.name}
        breadcrumb={crumbs(r.name)}
        description={`${r.code} · ${formatDays(r.weekdays)}`}
        actions={
          canEdit ? (
            active ? (
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => setArchiving(true)}>
                  <Archive className="size-4" /> Archive
                </Button>
                <Link to={`/routes/${r.id}/edit`} className={buttonClasses({})}>
                  <Pencil className="size-4" /> Edit route
                </Link>
              </div>
            ) : (
              <Button onClick={() => setRestoring(true)}>
                <RotateCcw className="size-4" /> Restore
              </Button>
            )
          ) : undefined
        }
      />
      {r.pendingChange && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-[var(--radius-md)] bg-warning-bg px-4 py-3 text-sm text-warning-fg">
          <CalendarClock className="size-4 shrink-0" aria-hidden />
          <span className="flex-1">
            A stop change made by {r.pendingChange.createdBy} applies from {formatDate(r.pendingChange.effectiveDate)}, because
            collection had already started that day.
            {r.pendingChange.reason ? ` Reason: ${r.pendingChange.reason}` : ''}
          </span>
          {canEdit && (
            <Button size="sm" variant="secondary" onClick={() => setCancelling(true)}>
              Cancel the change
            </Button>
          )}
        </div>
      )}
      <DetailPageWithTabs
        activeTab={tab}
        onTabChange={(t) =>
          setParams(
            (prev) => {
              const next = new URLSearchParams(prev)
              if (t === 'overview') next.delete('tab')
              else next.set('tab', t)
              return next
            },
            { replace: true },
          )
        }
        header={
          <div className="flex flex-wrap items-center gap-3 p-5">
            <span className="text-lg font-semibold text-text-heading">
              {r.code} · {r.name}
            </span>
            {active ? <StatusBadge tone="success">Active</StatusBadge> : <StatusBadge tone="neutral">Archived</StatusBadge>}
            {r.estateCount === 0 && (
              <span className="inline-flex items-center rounded-full border border-border px-2 py-0.5 text-xs text-text-muted">
                No estates yet
              </span>
            )}
          </div>
        }
        tabs={[
          { id: 'overview', label: 'Overview', content: <RouteOverview route={r} linkPeople={linkPeople} /> },
          { id: 'map', label: 'Map', content: <MapTab route={r} /> },
          {
            id: 'estates',
            label: `Estates (${r.estateCount})`,
            content: (
              <DataTable
                columns={stopColumns(canEditEstates)}
                rows={r.stops}
                rowKey={(s) => String(s.estateId)}
                pageSize={50}
                emptyState={
                  <EmptyState
                    title="No estates yet"
                    description={canEdit && active ? 'Edit the route to add its estates in visiting order.' : 'This route has no estates.'}
                  />
                }
              />
            ),
          },
          {
            id: 'agents',
            label: 'Agent history',
            content: (
              <DataTable
                columns={historyColumns(linkPeople)}
                rows={r.history}
                rowKey={(a) => String(a.id)}
                valign="top"
                emptyState={<EmptyState title="No agent yet" description="No agent has been assigned to this route." />}
              />
            ),
          },
          { id: 'changes', label: 'Changes', content: <ChangesTab routeId={r.id} /> },
        ]}
      />

      {archiving && <ArchiveRouteModal routeId={r.id} routeName={r.name} onClose={() => setArchiving(false)} />}
      <LightConfirmModal
        open={restoring}
        onClose={() => setRestoring(false)}
        onConfirm={() => restore.mutate()}
        loading={restore.isPending}
        title={`Restore ${r.name}?`}
        message="It becomes active again with no estates and no agent; add them by editing the route."
        confirmLabel="Restore route"
      >
        {restore.isError && (
          <p role="alert" className="mt-2 text-sm text-danger">
            {restore.error instanceof ApiError ? restore.error.message : 'The route could not be restored.'}
          </p>
        )}
      </LightConfirmModal>
      <LightConfirmModal
        open={cancelling}
        onClose={() => setCancelling(false)}
        onConfirm={() => cancel.mutate()}
        loading={cancel.isPending}
        title="Cancel the scheduled stop change?"
        message="The stops stay as they are now, on this route and on any route the change would have moved an estate from."
        confirmLabel="Cancel the change"
        cancelLabel="Keep it"
      >
        {cancel.isError && (
          <p role="alert" className="mt-2 text-sm text-danger">
            {cancel.error instanceof ApiError ? cancel.error.message : 'The change could not be cancelled.'}
          </p>
        )}
      </LightConfirmModal>
    </div>
  )
}
