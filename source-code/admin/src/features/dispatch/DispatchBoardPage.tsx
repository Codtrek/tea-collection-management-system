import { lazy, Suspense, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeftRight,
  CalendarDays,
  History,
  ListChecks,
  Loader2,
  Map as MapIcon,
  RefreshCw,
  Table as TableIcon,
  UserCheck,
  UserX,
  Users,
} from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { DataTable, RowAction } from '@/components/data/DataTable'
import { EmptyState } from '@/components/data/EmptyState'
import { ErrorState } from '@/components/data/ErrorState'
import { AlertList, type AlertListItem } from '@/components/patterns/AlertList'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { useToast } from '@/components/ui/Toast'
import { useAuth } from '@/context/AuthContext'
import { cn } from '@/lib/cn'
import * as dispatchService from '@/services/dispatch'
import { agentHistoryHref } from '@/features/employees/links'
import { type AgentAction, AgentCardList } from './AgentCardList'
import { agentColumns } from './board-columns'
import { CoverModal } from './CoverModal'
import { DispatchSummary } from './DispatchSummary'
import { FilterBar } from './FilterBar'
import {
  readFilters,
  routeColourIndex,
  summaryCounts,
  visibleAgents,
  visibleRoutes,
  writeFilters,
  type DispatchFilters,
} from './dispatch-view'
import { MapLegend } from './MapLegend'
import { ReassignRouteModal } from './ReassignRouteModal'
import { RouteScheduleModal } from './RouteScheduleModal'
import { factoryToday } from './status'
import { AgentDetailsPanel } from './AgentDetailsPanel'
import type { BoardAgent } from './types'
import { formatDate } from '@/lib/format'

// Leaflet is the heaviest dependency on this page — load it only when the board opens.
const DispatchMap = lazy(() => import('./DispatchMap').then((m) => ({ default: m.DispatchMap })))

const POLL_MS = 30_000

type Dialog =
  | { kind: 'reassign'; agent: BoardAgent | null; routeId: number | null }
  | { kind: 'cover'; agent: BoardAgent }
  | { kind: 'schedule'; routeId: number | null }
  | null

const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

/*
  COL-05 — Agent Dispatch Board. Left: the agents, their routes, status, kg collected so far
  and how fresh their last location is. Right: a map of pins + route lines. Positions are
  LAST KNOWN fixes from agents' phones during a shift — the page says how old they are and
  refreshes every 30 s; it never claims to be live. Permissions are data-driven: view = see
  the board · edit = mark absent / send cover / reassign for today. A permanent change of agent
  and the weekly days need routes: edit instead.
  Routes run on scheduled dates (Route-Schedule-Addendum): a date picker shows another day's
  plan; absence, covers and reassignment stay today-only, so those actions only show for today.
*/
export function DispatchBoardPage() {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const { can } = useAuth()
  const canEdit = can('dispatch', 'edit')
  // a route's weekly days and its permanent agent are Routes decisions (Routes-Addendum §7)
  const canChangeRoutes = can('routes', 'edit')
  const navigate = useNavigate()
  // an agent's history lives on their Employee page, which needs both employee and collection access
  const canSeeHistory = can('employees', 'view') && can('collection', 'view')

  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [dialog, setDialog] = useState<Dialog>(null)
  // the date, the Table/Map view and every filter live in the URL (shareable, kept across views)
  const [params, setParams] = useSearchParams()
  // react-router keeps `params` stable until the URL changes, so this is too
  const filters = useMemo(() => readFilters(params), [params])
  const setFilters = (f: Partial<DispatchFilters>) => setParams(writeFilters(params, f), { replace: true })
  const today = factoryToday()
  const date = /^\d{4}-\d{2}-\d{2}$/.test(params.get('date') ?? '') ? (params.get('date') as string) : today
  const setDate = (d: string) => {
    const next = new URLSearchParams(params)
    if (d && d !== today) next.set('date', d)
    else next.delete('date')
    setParams(next, { replace: true })
  }
  const isToday = date === today

  const board = useQuery({
    queryKey: ['dispatch', 'board', date],
    queryFn: () => dispatchService.getBoard(date),
    // only today's board is live; another day's plan doesn't need polling
    refetchInterval: isToday ? POLL_MS : false,
  })

  const availableMutation = useMutation({
    mutationFn: (agentId: number) => dispatchService.markAvailable(agentId),
    onSuccess: () => {
      toast('Marked available — any cover on their route ends')
      void queryClient.invalidateQueries({ queryKey: ['dispatch'] })
      void queryClient.invalidateQueries({ queryKey: ['collections'] })
    },
    onError: (err) => toast(err instanceof Error ? err.message : 'Could not update this agent', 'danger'),
  })

  const data = board.data
  const columns = useMemo(() => agentColumns(), [])
  const counts = useMemo(() => (data ? summaryCounts(data) : null), [data])
  const shownAgents = useMemo(() => (data ? visibleAgents(data, filters) : []), [data, filters])
  // the board, narrowed to what the filters show — the map draws exactly this
  const hiddenKey = filters.hidden.join(',')
  const layers = useMemo(
    () => ({
      stops: !hiddenKey.includes('stops'),
      paths: !hiddenKey.includes('paths'),
      positions: !hiddenKey.includes('positions'),
    }),
    [hiddenKey],
  )
  const colourOf = useMemo(() => (routeId: number) => (data ? routeColourIndex(data, routeId) : 1), [data])
  // agents with a route that day but no fix that day: listed, never placed on the map
  const noLocation = shownAgents.filter((a) => !a.position && a.scheduledRoutes.length > 0 && !a.absent)
  const shownBoard = useMemo(
    () => (data ? { ...data, agents: shownAgents, routes: visibleRoutes(data, filters) } : null),
    [data, shownAgents, filters],
  )

  const alerts = useMemo<AlertListItem[]>(() => {
    if (!data || !isToday) return []
    const items: AlertListItem[] = []
    const byId = new Map(data.agents.map((a) => [a.agentId, a]))

    // a route whose handling agent is absent and has no cover → needs action
    for (const r of data.routes) {
      const owner = r.agentId !== null ? byId.get(r.agentId) : undefined
      if (!owner?.absent || r.covered) continue
      const pending = data.coverRequests.find((c) => c.routeId === r.routeId && c.status === 'PENDING')
      const lapsed = data.coverRequests.filter((c) => c.routeId === r.routeId && c.status !== 'PENDING')
      if (pending) {
        items.push({
          key: `pending-${pending.id}`,
          urgency: 'warning',
          title: `Waiting for ${pending.agentName} to answer for ${r.name}`,
          detail: `Asked by ${pending.requestedBy}${pending.expiresAt ? ` — lapses at ${fmtTime(pending.expiresAt)}` : ''}. ${owner.name} is absent.`,
        })
      } else {
        items.push({
          key: `uncovered-${r.routeId}`,
          urgency: 'critical',
          title: `${r.name} has no agent today`,
          detail: lapsed.length
            ? `${lapsed.map((c) => `${c.agentName} ${c.status === 'DECLINED' ? 'declined' : 'did not answer'}`).join('; ')}. Ask the next candidate.`
            : `${owner.name} is absent and nobody is covering.`,
          actions: canEdit ? (
            <Button size="sm" onClick={() => setDialog({ kind: 'cover', agent: owner })}>
              {lapsed.length ? 'Ask next candidate' : 'Find cover'}
            </Button>
          ) : undefined,
        })
      }
    }

    // not checked in by the shift-start cutoff — an alert, never automatic absence
    for (const m of data.missedCheckins) {
      const agent = byId.get(m.agentId)
      items.push({
        key: `missed-${m.agentId}`,
        urgency: 'warning',
        title: `${m.name} hasn’t started a shift`,
        detail: `${m.routeName ?? 'No route'} — expected by ${m.shiftStartTime}. This is an alert, not an absence.`,
        actions:
          canEdit && agent ? (
            <Button size="sm" variant="secondary" onClick={() => setDialog({ kind: 'cover', agent })}>
              Mark absent
            </Button>
          ) : undefined,
      })
    }
    return items
  }, [data, canEdit, isToday])

  const selectedAgent = data?.agents.find((a) => a.agentId === selectedId) ?? null

  /** One list of row actions for both the table (icon buttons) and the small-screen cards (a menu). */
  const actionsFor = (a: BoardAgent): AgentAction[] => {
    const list: AgentAction[] = [
      {
        key: 'stops',
        icon: <ListChecks className="size-4" />,
        label: isToday ? 'View today’s stops' : 'View stops',
        onClick: () => setSelectedId(a.agentId),
      },
    ]
    if (canSeeHistory)
      list.push({ key: 'history', icon: <History className="size-4" />, label: 'View history', onClick: () => navigate(agentHistoryHref(a.employeeId)) })
    if (canEdit && isToday) {
      list.push({
        key: 'reassign',
        icon: <ArrowLeftRight className="size-4" />,
        label: 'Reassign route',
        onClick: () => setDialog({ kind: 'reassign', agent: a, routeId: a.routeId }),
      })
      if (a.absent) {
        list.push(
          { key: 'cover', icon: <UserX className="size-4" />, label: 'Find cover', onClick: () => setDialog({ kind: 'cover', agent: a }) },
          { key: 'available', icon: <UserCheck className="size-4" />, label: 'Mark available', onClick: () => availableMutation.mutate(a.agentId) },
        )
      } else {
        list.push({
          key: 'absent',
          icon: <UserX className="size-4" />,
          label: 'Mark absent / find cover',
          tone: 'danger',
          onClick: () => setDialog({ kind: 'cover', agent: a }),
        })
      }
    }
    return list
  }
  const noAgents = (
    <EmptyState
      icon={<Users className="size-6" strokeWidth={1.5} />}
      title="No collection agents yet"
      description="Agents appear here once they are registered with the factory."
    />
  )
  const noMatch = (
    <EmptyState
      icon={<Users className="size-6" strokeWidth={1.5} />}
      title="No agents match these filters"
      description="Clear a filter or pick another card to see more."
    />
  )

  return (
    <div>
      <PageHeader
        title="Agent Dispatch"
        breadcrumb={[
          { label: 'Home', to: '/dashboard' },
          { label: 'Tea Leaf Collection', to: '/collections' },
          { label: 'Agent Dispatch' },
        ]}
        description="Where each collection agent is, which route they run on the chosen day, and who is covering for whom. Locations are last-known fixes from agents on shift — check the age beside each."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="View" className="inline-flex rounded-[var(--radius-sm)] border border-border bg-surface p-0.5">
              {(['table', 'map'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={filters.view === v}
                  onClick={() => setFilters({ view: v })}
                  className={cn(
                    'inline-flex h-8 items-center gap-1.5 rounded-[calc(var(--radius-sm)-2px)] px-3 text-sm font-medium',
                    filters.view === v ? 'bg-primary text-white' : 'text-text-muted hover:bg-surface-hover hover:text-text',
                  )}
                >
                  {v === 'table' ? <TableIcon className="size-4" aria-hidden /> : <MapIcon className="size-4" aria-hidden />}
                  {v === 'table' ? 'Table' : 'Map'}
                </button>
              ))}
            </div>
            {data && isToday && (
              <span className="tabular hidden text-xs text-text-muted sm:inline">
                Updated {fmtTime(data.generatedAt)} · refreshes every 30 s
              </span>
            )}
            <div className="w-40">
              <Input
                type="date"
                aria-label="Board date"
                value={date}
                onChange={(e) => setDate(e.target.value || today)}
              />
            </div>
            {!isToday && (
              <Button variant="ghost" onClick={() => setDate(today)}>
                Today
              </Button>
            )}
            <Button variant="secondary" onClick={() => setDialog({ kind: 'schedule', routeId: null })}>
              <CalendarDays className="size-4" /> Route schedules
            </Button>
            <Button variant="secondary" onClick={() => void board.refetch()} loading={board.isFetching && !board.isPending}>
              <RefreshCw className="size-4" /> Refresh
            </Button>
            {canEdit && isToday && (
              <Button onClick={() => setDialog({ kind: 'reassign', agent: null, routeId: null })}>
                <ArrowLeftRight className="size-4" /> Reassign Route
              </Button>
            )}
          </div>
        }
      />

      {board.isPending ? (
        <div className="flex items-center justify-center rounded-[var(--radius-lg)] border border-border bg-surface py-16">
          <Loader2 className="size-6 animate-spin text-text-muted" aria-hidden />
        </div>
      ) : board.isError || !data ? (
        <ErrorState onRetry={() => void board.refetch()} />
      ) : (
        <>
          {alerts.length > 0 && <AlertList items={alerts} className="mb-4" />}
          {!isToday && (
            <p className="mb-4 rounded-[var(--radius-md)] border border-border bg-surface px-3 py-2 text-sm text-text-muted">
              Showing the plan for {data.date}: which routes run and who is responsible. Absence, covers and reassignment
              can only be set for today.
            </p>
          )}
          {data.routes.some((r) => !r.scheduled) && (
            <p className="mb-4 text-xs text-text-muted">
              Not scheduled {isToday ? 'today' : 'that day'}:{' '}
              {data.routes
                .filter((r) => !r.scheduled)
                .map((r) => `${r.name}${r.nextCollectionDay ? ` (next ${formatDate(r.nextCollectionDay)})` : ''}`)
                .join(' · ')}
            </p>
          )}

          {counts && <DispatchSummary counts={counts} active={filters.card} onSelect={(card) => setFilters({ card })} />}
          <FilterBar board={data} filters={filters} onChange={setFilters} />

          {/* Dispatch-Map addendum: one view at a time (Table / Map), chosen in the header and kept in
              the URL with the filters. Below 768px the table becomes cards. */}
          {/* `relative`: below 1536px the details panel sits over the top-right of this area */}
          {/* on a phone the panel is a bottom sheet (half the screen): pad the page so its end can scroll clear of it */}
          <div className={cn('relative grid gap-4', selectedAgent && 'max-md:pb-[50dvh] 2xl:grid-cols-[minmax(0,1fr)_360px]')}>
            <div className="min-w-0">
            {filters.view === 'table' ? (
              <div className="min-w-0">
                <div data-testid="dispatch-table" className="hidden md:block">
                  <DataTable
                    columns={columns}
                    rows={shownAgents}
                    rowKey={(a) => String(a.agentId)}
                    pageSize={10}
                    onRowClick={(a) => setSelectedId(a.agentId)}
                    highlightRowKey={selectedId !== null ? String(selectedId) : undefined}
                    valign="top"
                    stickyFirstColumn
                    emptyState={data.agents.length === 0 ? noAgents : noMatch}
                    actions={(a) => (
                      <>
                        {actionsFor(a).map((act) => (
                          <RowAction key={act.key} icon={act.icon} label={act.label} tone={act.tone} onClick={act.onClick} />
                        ))}
                      </>
                    )}
                  />
                </div>
                <AgentCardList
                  agents={shownAgents}
                  selectedId={selectedId}
                  onSelect={setSelectedId}
                  actionsFor={actionsFor}
                  empty={<div className="md:hidden">{data.agents.length === 0 ? noAgents : noMatch}</div>}
                />
              </div>
            ) : (
              <section
                data-testid="dispatch-map"
                aria-label="Map of the day’s stops and agent locations"
                // `isolate`: Leaflet's panes (z 400–1000) stay inside the map, under every overlay
                className="relative isolate h-[420px] overflow-hidden rounded-[var(--radius-lg)] border border-border bg-surface md:h-[560px]"
              >
                <Suspense
                  fallback={
                    <div className="flex h-full items-center justify-center text-text-muted">
                      <Loader2 className="size-6 animate-spin" aria-hidden />
                    </div>
                  }
                >
                  {shownBoard && (
                    <DispatchMap
                      board={shownBoard}
                      colourOf={colourOf}
                      layers={layers}
                      // an agent picked in the filters is highlighted and zoomed to, like a click
                      selectedAgentId={selectedId ?? filters.agent}
                      selectedRouteId={filters.route}
                      onSelectAgent={setSelectedId}
                    />
                  )}
                </Suspense>
              </section>
            )}
            {filters.view === 'map' && shownBoard && (
              <div className="mt-3 flex flex-col gap-3">
                <MapLegend routes={shownBoard.routes} colourOf={colourOf} />
                {noLocation.length > 0 && (
                  <p className="text-sm text-text-muted">
                    <span className="font-medium text-text">No location {isToday ? 'today' : 'that day'}:</span>{' '}
                    {noLocation.map((a) => a.name).join(', ')}. They get a marker once their phone sends a location during a
                    shift; no position is ever estimated.
                  </p>
                )}
              </div>
            )}
            </div>
            {selectedAgent && (
              <AgentDetailsPanel
                key={selectedAgent.agentId}
                board={data}
                agent={selectedAgent}
                isToday={isToday}
                actions={actionsFor(selectedAgent).filter((act) => act.key !== 'stops')}
                onClose={() => setSelectedId(null)}
              />
            )}
          </div>

          {dialog?.kind === 'reassign' && (
            <ReassignRouteModal
              key={`${dialog.agent?.agentId ?? 'any'}-${dialog.routeId ?? 'any'}`}
              open
              board={data}
              routeId={dialog.routeId}
              agentId={dialog.agent?.agentId ?? null}
              canChangeRoutes={canChangeRoutes}
              onClose={() => setDialog(null)}
            />
          )}
          {dialog?.kind === 'cover' && (
            <CoverModal
              key={`${dialog.agent.agentId}-${dialog.agent.absent}`}
              open
              // the live row, so the modal advances from "mark absent" to "find cover" once the board refreshes
              agent={data.agents.find((a) => a.agentId === dialog.agent.agentId) ?? dialog.agent}
              onClose={() => setDialog(null)}
            />
          )}
          {dialog?.kind === 'schedule' && (
            <RouteScheduleModal
              open
              routes={data.routes}
              initialRouteId={dialog.routeId}
              canEdit={canEdit}
              canChangeRoutes={canChangeRoutes}
              onClose={() => setDialog(null)}
            />
          )}

        </>
      )}
    </div>
  )
}
