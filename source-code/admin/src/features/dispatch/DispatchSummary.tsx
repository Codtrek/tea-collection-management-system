import { cn } from '@/lib/cn'
import { CARD_LABELS, CARD_ORDER, type CardKey } from './dispatch-view'

/*
  The day at a glance (Dispatch-Map addendum §A): counts from the board the server sent, for the
  selected date. Each card is a filter for the table and the map; clicking the active card clears
  it. The pressed state is announced, not shown by colour alone.
*/
export function DispatchSummary({
  counts,
  active,
  onSelect,
}: {
  counts: Record<CardKey, number>
  active: CardKey | null
  onSelect: (card: CardKey | null) => void
}) {
  return (
    <div role="group" aria-label="Filter by" className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
      {CARD_ORDER.map((key) => {
        const on = active === key
        return (
          <button
            key={key}
            type="button"
            aria-pressed={on}
            onClick={() => onSelect(on ? null : key)}
            className={cn(
              'flex flex-col items-start rounded-[var(--radius-md)] border bg-surface px-3 py-2.5 text-left transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand',
              on ? 'border-primary ring-1 ring-primary' : 'border-border',
            )}
          >
            <span className="text-xs text-text-muted">{CARD_LABELS[key]}</span>
            <span className="tabular text-xl font-semibold text-text-heading">{counts[key]}</span>
            {on && <span className="text-[11px] font-medium text-primary">Filtering · click to clear</span>}
          </button>
        )
      })}
    </div>
  )
}
