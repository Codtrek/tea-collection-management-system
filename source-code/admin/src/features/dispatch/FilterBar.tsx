import { X } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Checkbox } from '@/components/ui/Checkbox'
import { Select } from '@/components/ui/Select'
import { hasFilters, LAYER_LABELS, MAP_LAYERS, type DispatchFilters } from './dispatch-view'
import type { BoardStatus, DispatchBoard } from './types'

const STATUSES: BoardStatus[] = ['Not started', 'On route', 'Covering', 'Completed', 'Absent', 'Not scheduled']

/*
  Route / agent / status filters for both views, and the map's layers (Dispatch-Map addendum §C).
  Everything writes to the URL, so a filtered view can be shared and survives switching views.
  Picking a route or an agent also highlights it on the map and zooms to it.
*/
export function FilterBar({
  board,
  filters,
  onChange,
}: {
  board: DispatchBoard
  filters: DispatchFilters
  onChange: (f: Partial<DispatchFilters>) => void
}) {
  const routes = board.routes.filter((r) => r.scheduled)
  return (
    <div className="mb-4 flex flex-wrap items-end gap-3">
      <div className="w-full sm:w-44">
        <Select
          label="Route"
          value={filters.route ?? ''}
          onChange={(e) => onChange({ route: e.target.value ? Number(e.target.value) : null })}
          options={[{ value: '', label: 'All routes' }, ...routes.map((r) => ({ value: String(r.routeId), label: r.name }))]}
        />
      </div>
      <div className="w-full sm:w-48">
        <Select
          label="Agent"
          value={filters.agent ?? ''}
          onChange={(e) => onChange({ agent: e.target.value ? Number(e.target.value) : null })}
          options={[
            { value: '', label: 'All agents' },
            ...[...board.agents].sort((a, b) => a.name.localeCompare(b.name)).map((a) => ({ value: String(a.agentId), label: a.name })),
          ]}
        />
      </div>
      <div className="w-full sm:w-40">
        <Select
          label="Status"
          value={filters.status ?? ''}
          onChange={(e) => onChange({ status: (e.target.value || null) as BoardStatus | null })}
          options={[{ value: '', label: 'All statuses' }, ...STATUSES.map((s) => ({ value: s, label: s }))]}
        />
      </div>
      {hasFilters(filters) && (
        <Button variant="ghost" size="sm" onClick={() => onChange({ card: null, route: null, agent: null, status: null })}>
          <X className="size-4" /> Clear filters
        </Button>
      )}
      {filters.view === 'map' && (
        <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-2 sm:ml-auto">
          <legend className="sr-only">Map layers</legend>
          {MAP_LAYERS.map((l) => (
            <Checkbox
              key={l}
              label={LAYER_LABELS[l]}
              checked={!filters.hidden.includes(l)}
              onChange={(e) =>
                onChange({ hidden: e.target.checked ? filters.hidden.filter((x) => x !== l) : [...filters.hidden, l] })
              }
            />
          ))}
        </fieldset>
      )}
    </div>
  )
}
