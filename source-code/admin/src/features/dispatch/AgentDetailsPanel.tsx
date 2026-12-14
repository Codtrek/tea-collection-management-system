import { useEffect, useRef } from 'react'
import { MapPinOff, X } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { StatusBadge } from '@/components/ui/StatusBadge'
import type { AgentAction } from './AgentCardList'
import { cn } from '@/lib/cn'
import { formatWeight } from '@/lib/format'
import { nearestStop, stopsForAgent } from './dispatch-view'
import { StopProgress } from './StopProgress'
import { BOARD_STATUS_TONE, FRESHNESS_TOKEN, freshnessLabel, tokenColor } from './status'
import type { BoardAgent, DayStop, DispatchBoard } from './types'

const timeOfDay = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

function StopRow({ s }: { s: DayStop }) {
  const done = s.status === 'done'
  return (
    <li className="flex gap-3 py-2">
      <span
        aria-hidden
        className={cn(
          'mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border-2 text-[11px] font-semibold',
          done ? 'border-primary bg-primary text-white' : s.next ? 'border-primary border-4 bg-surface text-primary' : 'border-border-strong bg-surface text-text-muted',
        )}
      >
        {done ? '✓' : s.order}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-text">
          <span className="sr-only">Stop {s.order}: </span>
          {s.name}
        </p>
        <p className="text-xs text-text-muted">
          {done
            ? `Done${s.visitedAt ? ` ${timeOfDay(s.visitedAt)}` : ''}${s.kg > 0 ? ` · ${formatWeight(s.kg)}` : ''}`
            : s.next
              ? 'Next stop'
              : 'Pending'}
          {s.tea.length > 0 && s.fertilizer.length === 0 && ' · tea pickup'}
        </p>
        {s.fertilizer.map((f) => (
          <p key={f.deliveryId} className="text-xs text-text-muted">
            Fertilizer: {f.item} {formatWeight(f.qtyKg)}
            {f.outcome ? ` · ${f.outcome}` : ''}
          </p>
        ))}
        {(s.lat === null || s.lng === null) && (
          <p className="inline-flex items-center gap-1 text-xs text-warning-fg">
            <MapPinOff className="size-3" aria-hidden /> No map location for this estate
          </p>
        )}
      </div>
    </li>
  )
}

/*
  The agent's day (Dispatch-Map addendum §D), opened from a table row, a card or a map marker.
  Everything comes from the board: route(s) and cover, status, last GPS fix of that day (time,
  accuracy, freshness), progress, and the stops in order. "Last seen near" is information only —
  the nearest of the agent's stops to the last fix; it never says anyone is off route.
  On a phone it is a bottom sheet; on laptop/desktop widths a panel over the right edge; from
  1536px a column beside the table / map.
*/
export function AgentDetailsPanel({
  board,
  agent,
  isToday,
  actions = [],
  onClose,
}: {
  board: DispatchBoard
  agent: BoardAgent
  isToday: boolean
  /** the same actions as the table row (reassign, absence / cover, history) — usable from the map */
  actions?: AgentAction[]
  onClose: () => void
}) {
  const ref = useRef<HTMLElement>(null)
  // opening it brings it into view (in the page flow from 768px, it can start below the fold)
  useEffect(() => {
    ref.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  }, [])
  const routes = stopsForAgent(board, agent)
  const allStops = routes.flatMap((r) => r.stops)
  const near = nearestStop(agent.position, allStops)
  const anySuggested = allStops.some((s) => s.status === 'pending')
  return (
    <aside
      ref={ref}
      aria-label={`${agent.name} — today`}
      className={cn(
        // phone: a bottom sheet · 768–1535px: over the top-right of the table / map area only, so
        // the page header and filters stay usable · 1536px+: a column beside the table / map
        'fixed inset-x-0 bottom-0 z-[var(--z-overlay)] max-h-[50dvh] overflow-y-auto rounded-t-[var(--radius-lg)] border border-border bg-surface p-4 shadow-[var(--shadow-4)]',
        'md:absolute md:inset-x-auto md:bottom-auto md:right-3 md:top-3 md:max-h-[min(536px,calc(100dvh_-_6rem))] md:w-[360px] md:rounded-[var(--radius-lg)]',
        '2xl:static 2xl:z-auto 2xl:max-h-none 2xl:w-auto 2xl:shadow-none',
      )}
    >
      <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-border md:hidden" aria-hidden />
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="truncate text-base font-semibold text-text-heading">{agent.name}</h2>
          <p className="text-xs text-text-muted">{agent.employeeId}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close details"
          className="flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-text-muted hover:bg-surface-hover hover:text-text"
        >
          <X className="size-4" />
        </button>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <StatusBadge tone={BOARD_STATUS_TONE[agent.status]}>{agent.onLeave ? 'On leave' : agent.status}</StatusBadge>
        {agent.scheduledRoutes.map((r) => (
          <StatusBadge key={r.routeId} tone={r.covering ? 'warning' : 'approved'}>
            {r.covering ? `Covering ${r.name}` : r.name}
          </StatusBadge>
        ))}
        {agent.scheduledRoutes.length === 0 && <span className="text-xs text-text-muted">No route {isToday ? 'today' : 'that day'}</span>}
      </div>

      {actions.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {actions.map((a) => (
            <Button key={a.key} size="sm" variant={a.tone === 'danger' ? 'secondary' : 'ghost'} onClick={a.onClick}>
              <span className="[&>svg]:size-4" aria-hidden>
                {a.icon}
              </span>
              {a.label}
            </Button>
          ))}
        </div>
      )}

      <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
        <div>
          <dt className="text-xs text-text-muted">Progress</dt>
          <dd className="mt-1">
            <StopProgress done={agent.stopsDone} total={agent.stopsTotal} />
          </dd>
        </div>
        <div>
          <dt className="text-xs text-text-muted">Collected so far</dt>
          <dd className="tabular mt-1 text-text">{formatWeight(agent.kgCollected)}</dd>
        </div>
        <div className="col-span-2">
          <dt className="text-xs text-text-muted">Last GPS</dt>
          <dd className="mt-1 flex items-center gap-2 text-text">
            <span aria-hidden className="size-2.5 rounded-full" style={{ backgroundColor: tokenColor(FRESHNESS_TOKEN[agent.freshness]) }} />
            {agent.position && agent.lastSeen ? (
              <span>
                {timeOfDay(agent.lastSeen)} · {freshnessLabel(agent)}
                {agent.position.accuracyM !== null && ` · ±${Math.round(agent.position.accuracyM)} m`}
              </span>
            ) : (
              <span>No location {isToday ? 'today' : 'that day'}</span>
            )}
          </dd>
          {near && (
            <p className="mt-1 text-xs text-text-muted">
              Last seen near: {near.name}, ~{near.distanceM.toLocaleString('en-GB')} m (for information only)
            </p>
          )}
        </div>
      </dl>

      {routes.map(({ route, stops }) => (
        <section key={route.routeId} className="mt-4 border-t border-border pt-3">
          <h3 className="text-sm font-semibold text-text-heading">
            {route.name}
            <span className="tabular ml-2 text-xs font-normal text-text-muted">
              {route.stopsDone}/{route.stopsTotal} stops
            </span>
          </h3>
          {stops.length === 0 ? (
            <p className="mt-1 text-sm text-text-muted">No stops {isToday ? 'today' : 'that day'}.</p>
          ) : (
            <ol className="divide-y divide-border">
              {stops.map((s) => (
                <StopRow key={`${s.estateId ?? s.name}-${s.order}`} s={s} />
              ))}
            </ol>
          )}
        </section>
      ))}
      {anySuggested && (
        <p className="mt-3 text-xs text-text-muted">
          Done stops are in the order they were visited. The rest are in a suggested order (nearest next); the agent
          chooses their own way.
        </p>
      )}
    </aside>
  )
}
