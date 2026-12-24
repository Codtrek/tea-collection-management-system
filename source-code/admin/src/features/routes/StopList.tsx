import { useState, type DragEvent } from 'react'
import { ArrowDown, ArrowUp, GripVertical, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { cn } from '@/lib/cn'
import type { DraftStop } from './draft'
import { NoLocation } from './NoLocation'
import { applyKey, applyMove, type StopMove } from './stop-list-logic'

export interface StopListProps {
  stops: DraftStop[]
  onChange: (stops: DraftStop[]) => void
  /** take back a stop added or moved here in this session (saved stops can only be moved away) */
  onUndo?: (estateId: number) => void
  /** read-only: no reordering (a change is already scheduled) */
  disabled?: boolean
  /** may edit estates: "No location" links to the estate's form (in a new tab) */
  canEditEstates?: boolean
}

/*
  The route's stops in visiting order. Reorder by dragging a row, with the up/down buttons, or
  with ↑ ↓ Home End on a row's handle. Every move is announced. No drag library (Routes-Addendum).
*/
export function StopList({ stops, onChange, onUndo, disabled, canEditEstates = false }: StopListProps) {
  const [announce, setAnnounce] = useState('')
  const [dragFrom, setDragFrom] = useState<number | null>(null)
  const [over, setOver] = useState<number | null>(null)

  const commit = (move: StopMove<DraftStop> | null, focus = false) => {
    if (!move) return
    onChange(move.list)
    setAnnounce(move.announce)
    if (focus) {
      // keep the keyboard on the stop that moved
      requestAnimationFrame(() => document.getElementById(`stop-handle-${move.list[move.index].estateId}`)?.focus())
    }
  }

  const onDrop = (e: DragEvent, to: number) => {
    e.preventDefault()
    if (dragFrom !== null) commit(applyMove(stops, dragFrom, to))
    setDragFrom(null)
    setOver(null)
  }

  if (stops.length === 0) {
    return (
      <p className="rounded-[var(--radius-md)] border border-dashed border-border px-4 py-6 text-center text-sm text-text-muted">
        No stops yet. Pick estates on the map or search for them below.
      </p>
    )
  }

  return (
    <div>
      <ol className="flex flex-col gap-1.5" aria-label="Stops in visiting order">
        {stops.map((s, i) => (
          <li
            key={s.estateId}
            draggable={!disabled}
            onDragStart={(e) => {
              setDragFrom(i)
              e.dataTransfer.effectAllowed = 'move'
              e.dataTransfer.setData('text/plain', String(s.estateId))
            }}
            onDragOver={(e) => {
              if (dragFrom === null) return
              e.preventDefault()
              setOver(i)
            }}
            onDragLeave={() => setOver((o) => (o === i ? null : o))}
            onDrop={(e) => onDrop(e, i)}
            onDragEnd={() => {
              setDragFrom(null)
              setOver(null)
            }}
            className={cn(
              'flex items-center gap-2 rounded-[var(--radius-md)] border bg-surface px-2 py-2',
              over === i && dragFrom !== i ? 'border-primary' : 'border-border',
              dragFrom === i && 'opacity-60',
            )}
          >
            <button
              type="button"
              id={`stop-handle-${s.estateId}`}
              disabled={disabled}
              aria-label={`Stop ${i + 1}, ${s.name}. Use the up and down arrow keys to move it.`}
              onKeyDown={(e) => {
                const move = applyKey(stops, i, e.key)
                if (move) {
                  e.preventDefault()
                  commit(move, true)
                }
              }}
              className="flex cursor-grab items-center rounded-[var(--radius-sm)] p-1 text-text-muted hover:bg-surface-hover disabled:cursor-not-allowed"
            >
              <GripVertical className="size-4" aria-hidden />
            </button>
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand-soft text-xs font-semibold tabular-nums text-primary">
              {i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-text-heading">{s.name}</p>
              <p className="truncate text-xs text-text-muted">
                {s.estateNo}
                {s.ownerName ? ` · ${s.ownerName}` : ''}
                {s.movedFrom ? ` · moving from ${s.movedFrom.routeName}` : !s.saved ? ' · new stop' : ''}
              </p>
              {(s.lat === null || s.lng === null) && <NoLocation estateNo={s.estateNo} estateName={s.name} canEdit={canEditEstates} />}
            </div>
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              aria-label={`Move ${s.name} up`}
              disabled={disabled || i === 0}
              onClick={() => commit(applyMove(stops, i, i - 1))}
            >
              <ArrowUp className="size-4" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              aria-label={`Move ${s.name} down`}
              disabled={disabled || i === stops.length - 1}
              onClick={() => commit(applyMove(stops, i, i + 1))}
            >
              <ArrowDown className="size-4" />
            </Button>
            {!s.saved && onUndo && !disabled && (
              <Button variant="ghost" size="sm" iconOnly aria-label={`Take ${s.name} off this route again`} onClick={() => onUndo(s.estateId)}>
                <Undo2 className="size-4" />
              </Button>
            )}
          </li>
        ))}
      </ol>
      <p className="sr-only" aria-live="polite" role="status">
        {announce}
      </p>
    </div>
  )
}
