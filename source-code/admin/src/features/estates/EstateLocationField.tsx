import { lazy, Suspense, useState } from 'react'
import { MapPin } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { COORDINATE_EXAMPLE, formatLatLng, locationProblem, parseCoordinates, round6, type LatLng } from '@/lib/coordinates'

const EstateLocationMap = lazy(() => import('./EstateLocationMap').then((m) => ({ default: m.EstateLocationMap })))

/*
  "Map location" on the estate add and edit forms. Optional: the pin is what the Routes map shows.
  Click the map to drop it, drag to move it, or paste coordinates; Clear removes it. Points outside
  Sri Lanka are refused here and again by the server. The address is never turned into a pin.
*/
export function EstateLocationField({
  value,
  onChange,
  factory,
}: {
  value: LatLng | null
  onChange: (next: LatLng | null) => void
  /** where the map opens when there is no pin */
  factory: LatLng | null
}) {
  const [text, setText] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [mapProblem, setMapProblem] = useState<string | null>(null)
  const [focusKey, setFocusKey] = useState(0)

  const applyPasted = () => {
    const r = parseCoordinates(text)
    if (!r.ok) {
      setProblem(r.error)
      return
    }
    setProblem(null)
    setMapProblem(null)
    setText('')
    onChange(r.point)
    setFocusKey((k) => k + 1)
  }

  const pick = (p: LatLng): boolean => {
    const point = { lat: round6(p.lat), lng: round6(p.lng) }
    const why = locationProblem(point.lat, point.lng)
    if (why) {
      setMapProblem(`${why} The pin was not moved.`)
      return false
    }
    setMapProblem(null)
    onChange(point)
    return true
  }

  const clear = () => {
    setProblem(null)
    setMapProblem(null)
    onChange(null)
    setFocusKey((k) => k + 1)
  }

  return (
    <div className="flex flex-col gap-3">
      <div>
        <h3 className="text-sm font-semibold text-text-heading">Map location (optional)</h3>
        <p className="text-xs text-text-muted">
          Click the map to drop a pin, then drag it to the right spot, or paste coordinates below. The Routes map shows the estate here.
        </p>
      </div>

      <Suspense fallback={<div className="h-72 w-full animate-pulse rounded-[var(--radius-md)] bg-surface-sunken" aria-hidden />}>
        <EstateLocationMap value={value} factory={factory} focusKey={focusKey} onPick={pick} />
      </Suspense>
      {mapProblem && (
        <p role="alert" className="text-[13px] text-danger-fg">
          {mapProblem}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex items-center gap-1.5 text-sm" aria-live="polite">
          <MapPin className="size-4 text-text-muted" aria-hidden />
          {value ? (
            <span>
              Pin: <span className="tabular-nums text-text">{formatLatLng(value)}</span>
            </span>
          ) : (
            <span className="text-text-muted">No pin set{factory ? '. The map is centred on the factory.' : '.'}</span>
          )}
        </p>
        <Button type="button" variant="secondary" size="sm" onClick={clear} disabled={!value}>
          Clear location
        </Button>
      </div>

      <div className="flex items-start gap-2">
        <div className="flex-1">
          <Input
            label="Paste coordinates"
            placeholder="6.8764, 79.9020"
            value={text}
            autoComplete="off"
            spellCheck={false}
            error={problem ?? undefined}
            hint={`For example ${COORDINATE_EXAMPLE}`}
            onChange={(e) => {
              setText(e.target.value)
              if (problem) setProblem(null)
            }}
            onKeyDown={(e) => {
              // Enter uses the pasted point; it never submits the whole form
              if (e.key === 'Enter') {
                e.preventDefault()
                applyPasted()
              }
            }}
          />
        </div>
        <Button type="button" variant="secondary" className="mt-6" onClick={applyPasted} disabled={!text.trim()}>
          Use
        </Button>
      </div>
    </div>
  )
}
