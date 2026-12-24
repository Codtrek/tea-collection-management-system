import { useId } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Loader2, Waypoints } from 'lucide-react'
import { ErrorState } from '@/components/data/ErrorState'
import { buttonClasses } from '@/components/ui/Button'
import { Card, CardHeader, CardTitle } from '@/components/ui/Card'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { factoryToday } from '@/features/dispatch/status'
import { formatDays } from '@/features/routes/route-logic'
import type { AgentRoutes } from '@/features/routes/types'
import { formatDate } from '@/lib/format'
import { getAgentRoutes } from '@/services/routes'
import { agentRoutesKey, sinceLabel } from './agent-routes'

/**
 * The routes an agent holds now, and the route he is covering today if any. Shared by the
 * Overview card and the top of the Routes tab.
 */
export function AgentCurrentRoutes({ data, today }: { data: Pick<AgentRoutes, 'current' | 'coveringToday'>; today: string }) {
  if (data.current.length === 0 && !data.coveringToday) {
    return (
      <p className="flex items-center gap-2 text-sm text-text-muted">
        <Waypoints className="size-4" aria-hidden /> No route assigned
      </p>
    )
  }
  return (
    <ul className="flex flex-col divide-y divide-border">
      {data.current.map((r) => (
        <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2.5 first:pt-0 last:pb-0">
          <div className="min-w-0">
            <Link to={`/routes/${r.id}`} className="font-medium text-primary hover:underline">
              <span className="tabular-nums">{r.code}</span> · {r.name}
            </Link>
            <p className="text-xs text-text-muted">
              {formatDays(r.weekdays)} · <span className="tabular-nums">{r.estateCount}</span>{' '}
              {r.estateCount === 1 ? 'estate' : 'estates'}
            </p>
          </div>
          <span className="text-xs text-text-muted">
            {sinceLabel(r.since, today)} <span className="tabular-nums">{formatDate(r.since)}</span>
          </span>
        </li>
      ))}
      {data.coveringToday && (
        <li className="flex flex-wrap items-center gap-2 py-2.5 first:pt-0 last:pb-0">
          <StatusBadge tone="warning">Cover today</StatusBadge>
          <Link to={`/routes/${data.coveringToday.routeId}`} className="font-medium text-primary hover:underline">
            <span className="tabular-nums">{data.coveringToday.routeCode}</span> · {data.coveringToday.routeName}
          </Link>
        </li>
      )}
    </ul>
  )
}

/**
 * Overview card "Current routes" (Routes-Addendum §8). "Assign route" only takes a route editor to
 * the Routes list: routes get their agent there, there is no second way to do it here.
 */
export function AgentRoutesCardView({
  state,
  canAssign,
  today,
  onRetry,
}: {
  state: { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; data: AgentRoutes }
  canAssign: boolean
  today: string
  onRetry?: () => void
}) {
  const titleId = useId()
  return (
    <Card className="p-5" role="region" aria-labelledby={titleId}>
      <CardHeader className="mb-3">
        <CardTitle id={titleId} className="text-base">
          Current routes
        </CardTitle>
        {canAssign && (
          <Link to="/routes" className={buttonClasses({ variant: 'secondary', size: 'sm' })}>
            Assign route
          </Link>
        )}
      </CardHeader>
      {state.kind === 'loading' && (
        <div className="flex justify-center py-4">
          <Loader2 className="size-5 animate-spin text-text-muted" aria-label="Loading routes" />
        </div>
      )}
      {state.kind === 'error' && <ErrorState title="Couldn't load this agent's routes" onRetry={onRetry} />}
      {state.kind === 'ready' && <AgentCurrentRoutes data={state.data} today={today} />}
    </Card>
  )
}

export function AgentRoutesCard({ employeeId, canAssign }: { employeeId: string; canAssign: boolean }) {
  const q = useQuery({ queryKey: agentRoutesKey(employeeId, 1), queryFn: () => getAgentRoutes(employeeId, 1) })
  return (
    <AgentRoutesCardView
      state={q.isPending ? { kind: 'loading' } : q.isError ? { kind: 'error' } : { kind: 'ready', data: q.data }}
      canAssign={canAssign}
      today={factoryToday()}
      onRetry={() => void q.refetch()}
    />
  )
}
