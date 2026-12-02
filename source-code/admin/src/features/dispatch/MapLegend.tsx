import { tokenColor } from './status'
import type { BoardRoute } from './types'

/** The legend under / beside the map: every colour shown with its route name, plus the marker key. */
export function MapLegend({ routes, colourOf }: { routes: BoardRoute[]; colourOf: (routeId: number) => number }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-text-muted">
      {routes.map((r) => (
        <span key={r.routeId} className="inline-flex items-center gap-1.5">
          <span aria-hidden className="h-1 w-5 rounded-full" style={{ backgroundColor: tokenColor(`route-${colourOf(r.routeId)}`) }} />
          <span className="text-text">{r.name}</span>
          <span className="tabular">
            {r.stopsDone}/{r.stopsTotal}
          </span>
        </span>
      ))}
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden className="flex size-4 items-center justify-center rounded-full border-2 border-text-muted bg-text-muted text-[9px] text-surface">
          ✓
        </span>
        Done
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden className="flex size-4 items-center justify-center rounded-full border-2 border-text-muted bg-surface text-[9px]">
          3
        </span>
        Pending (suggested order)
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden className="size-4 rounded-full border-4 border-text-muted bg-surface" />
        Next
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden className="h-0 w-5 border-t-2 border-dashed border-text-muted" />
        Approximate path
      </span>
      <span>Agents: solid &lt; 5 min · faded 5–30 min · grey = older (“Last seen”)</span>
      <span>A filled circle with a number = several markers close together; zoom in to separate them</span>
    </div>
  )
}
