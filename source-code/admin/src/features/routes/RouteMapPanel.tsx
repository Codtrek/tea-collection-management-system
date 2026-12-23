import { lazy, Suspense } from 'react'
import { Loader2 } from 'lucide-react'
import type { RouteStopsMapProps } from './RouteStopsMap'

const RouteStopsMap = lazy(() => import('./RouteStopsMap').then((m) => ({ default: m.RouteStopsMap })))

/** The lazy map in its box, with its legend and the "not roads" note under it. */
export function RouteMapPanel(props: RouteStopsMapProps & { height?: string }) {
  return (
    <div>
      <div
        // `isolate`: Leaflet's panes (z 400–1000) stay inside the map, under every overlay
        className={`relative isolate overflow-hidden rounded-[var(--radius-lg)] border border-border bg-surface ${props.height ?? 'h-[420px]'}`}
      >
        <Suspense
          fallback={
            <div className="flex h-full items-center justify-center text-text-muted">
              <Loader2 className="size-6 animate-spin" aria-hidden />
            </div>
          }
        >
          <RouteStopsMap {...props} />
        </Suspense>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span className="size-3 rounded-full bg-primary" aria-hidden /> This route’s stops, numbered
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-3 rounded-full border-2 border-brand bg-surface" aria-hidden /> On no route
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-3 rounded-full border-2 border-text-muted bg-surface" aria-hidden /> On another route
        </span>
        <span className="font-medium text-text">Lines show stop order, not roads</span>
      </div>
    </div>
  )
}
