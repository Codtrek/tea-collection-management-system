import { useState } from 'react'
import { Link } from 'react-router-dom'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, History, Loader2 } from 'lucide-react'
import { DataTable, type Column } from '@/components/data/DataTable'
import { EmptyState } from '@/components/data/EmptyState'
import { ErrorState } from '@/components/data/ErrorState'
import { Button } from '@/components/ui/Button'
import { Card, CardHeader, CardTitle } from '@/components/ui/Card'
import { factoryToday } from '@/features/dispatch/status'
import { assignmentEnd, assignmentType, endNote } from '@/features/routes/assignment-labels'
import type { AgentRoutes, RouteAssignment } from '@/features/routes/types'
import { formatDate } from '@/lib/format'
import { getAgentRoutes } from '@/services/routes'
import { agentRoutesKey } from './agent-routes'
import { AgentCurrentRoutes } from './AgentRoutesCard'

const PAGE_SIZE = 25

const columns: Column<RouteAssignment>[] = [
  {
    key: 'route',
    header: 'Route',
    minWidth: 180,
    render: (a) => (
      <Link to={`/routes/${a.routeId}`} className="text-primary hover:underline">
        <span className="tabular-nums">{a.routeCode}</span> · {a.routeName}
      </Link>
    ),
  },
  { key: 'type', header: 'Type', render: (a) => assignmentType(a) },
  { key: 'from', header: 'From', render: (a) => <span className="tabular-nums whitespace-nowrap">{formatDate(a.validFrom)}</span> },
  {
    key: 'to',
    header: 'To',
    minWidth: 160,
    render: (a) => {
      const end = assignmentEnd(a)
      const note = endNote(a)
      return (
        <div className="flex flex-col gap-0.5">
          {'date' in end ? <span className="tabular-nums whitespace-nowrap">{formatDate(end.date)}</span> : <span className="text-text-muted">{end.label}</span>}
          {note && <span className="text-xs text-text-muted">{note}</span>}
        </div>
      )
    },
  },
  { key: 'by', header: 'Assigned by', render: (a) => a.createdBy },
  { key: 'reason', header: 'Reason', minWidth: 200, render: (a) => a.reason ?? <span className="text-text-muted">None given</span> },
]

/** The Routes tab once loaded: the routes he holds now, then every assignment, newest first. */
export function AgentRoutesView({
  data,
  page,
  today,
  onPage,
}: {
  data: AgentRoutes
  page: number
  today: string
  onPage: (page: number) => void
}) {
  const pageCount = Math.max(1, Math.ceil(data.total / PAGE_SIZE))
  return (
    <div className="flex flex-col gap-4">
      <Card className="p-5">
        <CardHeader className="mb-3">
          <CardTitle className="text-base">Current routes</CardTitle>
        </CardHeader>
        <AgentCurrentRoutes data={data} today={today} />
      </Card>
      <section aria-labelledby="route-history" className="flex flex-col gap-3">
        <h2 id="route-history" className="text-base font-semibold text-text-heading">
          Route history
        </h2>
        <DataTable
          columns={columns}
          rows={data.history}
          rowKey={(a) => String(a.id)}
          pageSize={PAGE_SIZE}
          emptyState={
            <EmptyState
              icon={<History className="size-6" strokeWidth={1.5} />}
              title="No route history"
              description="Routes this agent is given, as primary or as cover, are listed here."
            />
          }
        />
        {pageCount > 1 && (
          <div className="flex items-center justify-end gap-2 text-sm text-text-muted">
            <span className="tabular">
              Page {page} of {pageCount}
            </span>
            <Button size="sm" variant="secondary" onClick={() => onPage(page - 1)} disabled={page <= 1} aria-label="Previous page">
              <ChevronLeft className="size-4" />
            </Button>
            <Button size="sm" variant="secondary" onClick={() => onPage(page + 1)} disabled={page >= pageCount} aria-label="Next page">
              <ChevronRight className="size-4" />
            </Button>
          </div>
        )}
      </section>
    </div>
  )
}

/** The agent profile's "Routes" tab (Routes-Addendum §8). Server-paged; the server sorts newest first. */
export function AgentRoutesTab({ employeeId }: { employeeId: string }) {
  const [page, setPage] = useState(1)
  const q = useQuery({
    queryKey: agentRoutesKey(employeeId, page),
    queryFn: () => getAgentRoutes(employeeId, page, PAGE_SIZE),
    placeholderData: keepPreviousData,
  })
  if (q.isPending) {
    return (
      <div className="flex items-center justify-center py-16">
        <Loader2 className="size-6 animate-spin text-text-muted" aria-label="Loading routes" />
      </div>
    )
  }
  if (q.isError) return <ErrorState title="Couldn't load this agent's routes" onRetry={() => void q.refetch()} />
  return <AgentRoutesView data={q.data} page={page} today={factoryToday()} onPage={setPage} />
}
