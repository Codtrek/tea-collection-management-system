import { Input } from '@/components/ui/Input'
import { Textarea } from '@/components/ui/Textarea'
import { cn } from '@/lib/cn'
import { WEEK_ORDER, WEEKDAY_LONG, WEEKDAY_SHORT, type DetailsDraft, type DetailsErrors } from './route-logic'

export interface RouteDetailsFormProps {
  draft: DetailsDraft
  errors: DetailsErrors
  onChange: (patch: Partial<DetailsDraft>) => void
  /** a new route may leave the code empty: the server then gives it the next free one */
  isNew: boolean
  /** the factory's next free code, prefilled on a new route */
  suggestedCode?: string
}

/** Step 1: name, code, area and the days the route is collected. */
export function RouteDetailsForm({ draft, errors, onChange, isNew, suggestedCode }: RouteDetailsFormProps) {
  const toggle = (d: number) =>
    onChange({ weekdays: draft.weekdays.includes(d) ? draft.weekdays.filter((x) => x !== d) : [...draft.weekdays, d].sort() })
  return (
    <div className="grid max-w-2xl gap-4">
      <Input
        label="Route name"
        required
        value={draft.name}
        maxLength={100}
        onChange={(e) => onChange({ name: e.target.value })}
        error={errors.name}
        placeholder="e.g. Hill Side"
      />
      <Input
        label="Code"
        required={!isNew}
        value={draft.code}
        maxLength={20}
        uppercase
        onChange={(e) => onChange({ code: e.target.value })}
        error={errors.code}
        hint={codeHint(isNew, draft.code, suggestedCode)}
      />
      <Textarea
        label="Area"
        value={draft.area}
        maxLength={500}
        rows={2}
        onChange={(e) => onChange({ area: e.target.value })}
        error={errors.area}
        hint="Optional: the villages or divisions the route covers."
      />
      <fieldset>
        <legend className="text-xs font-medium uppercase tracking-wide text-text-muted">Collection days</legend>
        <div className="mt-1.5 flex flex-wrap gap-2">
          {WEEK_ORDER.map((d) => {
            const on = draft.weekdays.includes(d)
            return (
              <button
                key={d}
                type="button"
                aria-pressed={on}
                aria-label={WEEKDAY_LONG[d]}
                onClick={() => toggle(d)}
                className={cn(
                  'h-9 min-w-14 rounded-full border px-3 text-sm font-medium transition-colors',
                  on ? 'border-primary bg-primary text-white' : 'border-border bg-surface text-text hover:bg-surface-hover',
                )}
              >
                {WEEKDAY_SHORT[d]}
              </button>
            )
          })}
        </div>
        <p className="mt-1.5 text-xs text-text-muted">
          {draft.weekdays.length === 0
            ? 'No days yet: the route won’t be collected until it has some.'
            : 'An agent runs one route a day, so the agent step checks these days against the agent’s other routes.'}
        </p>
        {errors.weekdays && <p className="mt-1 text-xs text-danger">{errors.weekdays}</p>}
      </fieldset>
    </div>
  )
}

function codeHint(isNew: boolean, code: string, suggested: string | undefined): string {
  if (!isNew) return 'Letters, digits or dashes; unique in the factory.'
  if (suggested && code.trim().toUpperCase() === suggested) return 'The factory’s next free code. You can change it.'
  return 'Letters, digits or dashes. Leave it empty to get the next free code.'
}
