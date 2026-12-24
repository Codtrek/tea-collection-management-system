import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { AlertTriangle, ArrowLeft, ArrowRight, CalendarClock, Info, Loader2, MapPinOff, Search } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { MultiStepWizard } from '@/components/patterns/MultiStepWizard'
import { ErrorState } from '@/components/data/ErrorState'
import { Button, buttonClasses } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input } from '@/components/ui/Input'
import { Textarea } from '@/components/ui/Textarea'
import { useToast } from '@/components/ui/Toast'
import { ApiError } from '@/lib/api'
import { formatDate } from '@/lib/format'
import {
  assignRouteAgent,
  createRoute,
  getEditorAgents,
  getNextRouteCode,
  getRoute,
  getRouteMap,
  setRouteStops,
  updateRoute,
} from '@/services/routes'
import { AgentStep } from './AgentStep'
import { agentStepIssue, type AgentChoice } from './agent-step'
import { matchesEstate, toDraftStop, type DraftStop } from './draft'
import { detailsOf, nothingToSave, reviewIssue, savePlan, STEPS, stepFromUrl, type SavePlan, type StepId } from './editor-logic'
import { MoveEstateModal } from './MoveEstateModal'
import { RouteDetailsForm } from './RouteDetailsForm'
import { RouteMapPanel } from './RouteMapPanel'
import { diffStops, formatDays, normaliseCode, validateDetails, type DetailsDraft, type DetailsErrors } from './route-logic'
import { StopList } from './StopList'
import type { EditorAgent, MapEstate, RouteDetail, RouteMap } from './types'
import { NoLocation } from './NoLocation'
import { useAuth } from '@/context/AuthContext'

const message = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback)

/*
  Create / edit a route (Routes-Addendum §5): Details · Estates · Agent · Review. A new route is
  created when its details are saved; the rest of the wizard then edits it like any route, and
  saves its stops and agent on Review.
*/
export function RouteEditorPage() {
  const { id } = useParams()
  return id ? <EditRoute id={Number(id)} /> : <NewRoute />
}

/* ── New: step 1 creates the route ───────────────────────────────────── */

function NewRoute() {
  // the Code field starts with the factory's next free code; if that can't be read the field
  // starts empty and the server picks the same code on save
  const next = useQuery({ queryKey: ['routes', 'next-code'], queryFn: getNextRouteCode, staleTime: 0 })
  if (next.isPending) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="size-5 animate-spin text-text-muted" aria-label="Loading" />
      </div>
    )
  }
  return <NewRouteForm suggestedCode={next.data?.code} />
}

function NewRouteForm({ suggestedCode }: { suggestedCode?: string }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { toast } = useToast()
  const [draft, setDraft] = useState<DetailsDraft>({ name: '', code: suggestedCode ?? '', area: '', weekdays: [] })
  const [errors, setErrors] = useState<DetailsErrors>({})
  const create = useMutation({
    mutationFn: () =>
      createRoute({
        name: draft.name.trim(),
        ...(normaliseCode(draft.code) ? { code: normaliseCode(draft.code) } : {}),
        area: draft.area.trim() || null,
        weekdays: draft.weekdays,
      }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['routes'] })
      toast(`Route ${r.code} created. Now add its estates in order.`)
      navigate(`/routes/${r.id}/edit?step=estates`, { replace: true })
    },
  })
  const save = () => {
    const e = validateDetails(draft, { codeRequired: false })
    setErrors(e)
    if (Object.keys(e).length === 0) create.mutate()
  }
  return (
    <div>
      <PageHeader
        title="New route"
        breadcrumb={[{ label: 'Home', to: '/dashboard' }, { label: 'Routes', to: '/routes' }, { label: 'New route' }]}
        description="Save the details first; then add the estates in visiting order and pick the agent."
      />
      <MultiStepWizard steps={[...STEPS]} current={0}>
        <Card className="p-5">
          <RouteDetailsForm
            draft={draft}
            errors={errors}
            onChange={(p) => setDraft((d) => ({ ...d, ...p }))}
            isNew
            suggestedCode={suggestedCode}
          />
          {create.isError && (
            <p role="alert" className="mt-4 rounded-[var(--radius-md)] bg-danger-bg px-3 py-2 text-sm text-danger-fg">
              {message(create.error, 'The route could not be created.')}
            </p>
          )}
          <div className="mt-6 flex justify-between gap-2">
            <Link to="/routes" className={buttonClasses({ variant: 'secondary' })}>
              Cancel
            </Link>
            <Button onClick={save} loading={create.isPending}>
              Save and continue <ArrowRight className="size-4" />
            </Button>
          </div>
        </Card>
      </MultiStepWizard>
    </div>
  )
}

/* ── Edit: load, then the wizard ──────────────────────────────────────── */

function EditRoute({ id }: { id: number }) {
  const route = useQuery({ queryKey: ['routes', id], queryFn: () => getRoute(id) })
  // always refetched when the tab regains focus: a pin set in another tab (the "No location" link)
  // then shows at once; the drafts below are kept
  const map = useQuery({ queryKey: ['routes', id, 'map'], queryFn: () => getRouteMap(id), staleTime: 0 })
  const header = (name?: string) => (
    <PageHeader
      title={name ? `Edit ${name}` : 'Edit route'}
      breadcrumb={[
        { label: 'Home', to: '/dashboard' },
        { label: 'Routes', to: '/routes' },
        ...(name ? [{ label: name, to: `/routes/${id}` }] : []),
        { label: 'Edit' },
      ]}
    />
  )
  if (route.isPending || map.isPending) {
    return (
      <div>
        {header()}
        <div className="flex items-center justify-center py-24" role="status" aria-label="Loading the route">
          <Loader2 className="size-6 animate-spin text-text-muted" aria-hidden />
        </div>
      </div>
    )
  }
  if (route.isError || map.isError) {
    const notFound = route.error instanceof ApiError && route.error.status === 404
    return (
      <div>
        {header()}
        <ErrorState
          title={notFound ? 'No such route' : "Couldn't load the route"}
          description={notFound ? 'This route does not exist in your factory.' : 'Something went wrong fetching the route.'}
          onRetry={
            notFound
              ? undefined
              : () => {
                  void route.refetch()
                  void map.refetch()
                }
          }
        />
      </div>
    )
  }
  if (route.data.status === 'archived') {
    return (
      <div>
        {header(route.data.name)}
        <ErrorState
          title={`${route.data.name} is archived`}
          description="Restore it from the route's page before editing it."
          onRetry={undefined}
        />
        <div className="mt-4 flex justify-center">
          <Link to={`/routes/${id}`} className={buttonClasses({ variant: 'secondary' })}>
            Open the route
          </Link>
        </div>
      </div>
    )
  }
  // keyed by the route: the drafts start from what was loaded, once
  return (
    <div>
      {header(route.data.name)}
      <RouteEditor key={route.data.id} route={route.data} map={map.data} />
    </div>
  )
}

function RouteEditor({ route, map }: { route: RouteDetail; map: RouteMap }) {
  const navigate = useNavigate()
  const { can } = useAuth()
  const canEditEstates = can('estateOwners', 'edit')
  const qc = useQueryClient()
  const { toast } = useToast()
  const [params, setParams] = useSearchParams()
  const step = stepFromUrl(params.get('step'), route.estateCount)
  const stepIndex = STEPS.findIndex((s) => s.id === step)
  const goTo = (s: StepId) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.set('step', s)
        return next
      },
      { replace: true },
    )

  const all = [...map.estates, ...map.noLocation]
  const byId = new Map(all.map((e) => [e.estateId, e]))
  const [details, setDetails] = useState<DetailsDraft>(() => detailsOf(route))
  const [detailErrors, setDetailErrors] = useState<DetailsErrors>({})
  const [stops, setStops] = useState<DraftStop[]>(() =>
    route.stops.map((s) => {
      const e = byId.get(s.estateId)
      return e
        ? toDraftStop(e, route.id)
        : { estateId: s.estateId, estateNo: s.estateNo, name: s.name, ownerName: s.ownerName, lat: s.lat, lng: s.lng, saved: true, movedFrom: null }
    }),
  )
  const current = route.nextAgent ?? route.agent
  const [agent, setAgent] = useState<AgentChoice>({ currentId: current?.agentId ?? null, pickedId: null, reason: '' })
  const [moveTarget, setMoveTarget] = useState<MapEstate | null>(null)
  // one reason for every estate this save moves; the server puts it on each one's audit entry
  const [moveReason, setMoveReason] = useState('')
  const [query, setQuery] = useState('')
  const [saveError, setSaveError] = useState<{ saved: string[]; failed: string; message: string; skipped: string[] } | null>(null)
  const [saving, setSaving] = useState(false)

  const agents = useQuery({ queryKey: ['routes', 'agents'], queryFn: getEditorAgents, enabled: step === 'agent' || step === 'review' })
  const locked = route.pendingChange !== null

  const inDraft = new Set(stops.map((s) => s.estateId))
  // the draft keeps its stops and order; a pin set meanwhile (in another tab) shows once the map reloads
  const shownStops = stops.map((s) => {
    const e = byId.get(s.estateId)
    return e && (e.lat !== s.lat || e.lng !== s.lng) ? { ...s, lat: e.lat, lng: e.lng } : s
  })
  const pick = (e: MapEstate) => {
    if (locked || inDraft.has(e.estateId)) return
    if (e.routeId !== null && e.routeId !== route.id) setMoveTarget(e)
    else setStops((s) => [...s, toDraftStop(e, route.id)])
  }

  const plan: SavePlan = savePlan(route, details, stops, agent, moveReason.trim())
  const reviewProblem = reviewIssue(plan, moveReason)
  const agentIssue = agentStepIssue(agents.data ?? [], route.id, details.weekdays, agent)

  const next = () => {
    if (step === 'details') {
      const e = validateDetails(details, { codeRequired: true })
      setDetailErrors(e)
      if (Object.keys(e).length > 0) return
    }
    if (step === 'agent' && agentIssue.problem) return
    goTo(STEPS[stepIndex + 1].id)
  }

  const save = async () => {
    setSaving(true)
    setSaveError(null)
    const saved: string[] = []
    const order: [keyof SavePlan, string][] = [
      ['details', 'Details'],
      ['stops', 'Stops'],
      ['agent', 'Agent'],
    ]
    const todo = order.filter(([k]) => plan[k] !== null)
    const notes: string[] = []
    for (const [i, [k, name]] of todo.entries()) {
      try {
        if (k === 'details') await updateRoute(route.id, plan.details!)
        if (k === 'stops') {
          const r = await setRouteStops(route.id, plan.stops!)
          if (!r.applied) notes.push(`The stop changes apply from ${formatDate(r.effectiveDate)}.`)
        }
        if (k === 'agent') {
          const r = await assignRouteAgent(route.id, plan.agent!)
          if (r.nextAgent && r.nextAgent.agentId === plan.agent!.agentId) notes.push(`${r.nextAgent.name} takes over from ${formatDate(r.nextAgent.since)}.`)
        }
        saved.push(name)
      } catch (e) {
        setSaveError({ saved, failed: name, message: message(e, 'The server refused the change.'), skipped: todo.slice(i + 1).map(([, n]) => n) })
        setSaving(false)
        void qc.invalidateQueries({ queryKey: ['routes'] })
        return
      }
    }
    setSaving(false)
    await qc.invalidateQueries({ queryKey: ['routes'] })
    toast(['Route saved.', ...notes].join(' '))
    navigate(`/routes/${route.id}`)
  }

  const candidates = query.trim() ? all.filter((e) => !inDraft.has(e.estateId) && matchesEstate(e, query)).slice(0, 8) : []
  const noLocation = map.noLocation.filter((e) => !inDraft.has(e.estateId))

  return (
    <>
      <MultiStepWizard steps={[...STEPS]} current={stepIndex} onStepClick={(i) => goTo(STEPS[i].id)}>
        <Card className="p-5">
          {step === 'details' && (
            <RouteDetailsForm draft={details} errors={detailErrors} onChange={(p) => setDetails((d) => ({ ...d, ...p }))} isNew={false} />
          )}

          {step === 'estates' && (
            <div className="flex flex-col gap-4">
              {locked && (
                <p role="status" className="flex gap-2 rounded-[var(--radius-md)] bg-warning-bg px-3 py-2 text-sm text-warning-fg">
                  <CalendarClock className="mt-0.5 size-4 shrink-0" aria-hidden />
                  <span>
                    A stop change is already scheduled for {formatDate(route.pendingChange!.effectiveDate)}. Cancel it on the route’s
                    page before changing the stops again.
                  </span>
                </p>
              )}
              {!locked && route.collectingToday && (
                <p className="flex gap-2 rounded-[var(--radius-md)] bg-surface-sunken px-3 py-2 text-sm text-text">
                  <Info className="mt-0.5 size-4 shrink-0 text-text-muted" aria-hidden />
                  Collection has started on this route today, so stop changes apply from tomorrow.
                </p>
              )}
              <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
                <RouteMapPanel
                  factory={map.factory}
                  routeName={details.name || route.name}
                  stops={shownStops}
                  others={map.estates}
                  onPick={locked ? undefined : pick}
                />
                <div className="flex flex-col gap-4">
                  <div>
                    <h3 className="mb-2 text-sm font-semibold text-text-heading">
                      Stops in visiting order <span className="font-normal text-text-muted">({stops.length})</span>
                    </h3>
                    <StopList
                      stops={shownStops}
                      canEditEstates={canEditEstates}
                      disabled={locked}
                      onChange={setStops}
                      onUndo={(id) => setStops((s) => s.filter((x) => x.estateId !== id))}
                    />
                    {stops.some((s) => s.saved) && (
                      <p className="mt-2 text-xs text-text-muted">
                        A supplier always stays on a route. To take an estate off this route, add it to another route.
                      </p>
                    )}
                  </div>
                  {!locked && (
                    <div>
                      <Input
                        label="Find an estate"
                        leadingIcon={<Search className="size-4" />}
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Name, owner, EST- or supplier number"
                      />
                      {query.trim() && (
                        <ul className="mt-2 flex flex-col gap-1" aria-label="Matching estates">
                          {candidates.length === 0 && <li className="text-sm text-text-muted">No estate matches “{query.trim()}”.</li>}
                          {candidates.map((e) => (
                            <EstatePickRow key={e.estateId} estate={e} routeId={route.id} onPick={pick} />
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                  {noLocation.length > 0 && (
                    <div>
                      <h3 className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-text-heading">
                        <MapPinOff className="size-4 text-text-muted" aria-hidden /> No location
                      </h3>
                      <p className="mb-2 text-xs text-text-muted">These estates have no map pin, so they can’t be picked on the map.</p>
                      <ul className="flex max-h-60 flex-col gap-1 overflow-y-auto">
                        {noLocation.map((e) => (
                          <EstatePickRow key={e.estateId} estate={e} routeId={route.id} onPick={pick} disabled={locked} noLocation canEditEstates={canEditEstates} />
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {step === 'agent' && (
            <AgentStep
              agents={agents.data}
              isPending={agents.isPending}
              isError={agents.isError}
              onRetry={() => void agents.refetch()}
              routeId={route.id}
              days={details.weekdays}
              current={current}
              choice={agent}
              onChange={(p) => setAgent((a) => ({ ...a, ...p }))}
            />
          )}

          {step === 'review' && (
            <ReviewStep
              route={route}
              plan={plan}
              stops={stops}
              agents={agents.data}
              details={details}
              moveReason={moveReason}
              onMoveReason={setMoveReason}
            />
          )}

          {step === 'agent' && agentIssue.problem && !agentIssue.clash && (
            <p className="mt-3 text-sm text-danger">{agentIssue.problem}</p>
          )}
          {saveError && (
            <div role="alert" className="mt-4 rounded-[var(--radius-md)] bg-danger-bg px-3 py-2 text-sm text-danger-fg">
              <p className="font-medium">
                {saveError.failed} not saved: {saveError.message}
              </p>
              <p className="mt-1">
                {saveError.saved.length > 0 ? `Saved: ${saveError.saved.join(', ')}.` : 'Nothing was saved.'}
                {saveError.skipped.length > 0 ? ` Not sent: ${saveError.skipped.join(', ')}.` : ''}
              </p>
            </div>
          )}

          <div className="mt-6 flex justify-between gap-2">
            {stepIndex === 0 ? (
              <Link to={`/routes/${route.id}`} className={buttonClasses({ variant: 'secondary' })}>
                Cancel
              </Link>
            ) : (
              <Button variant="secondary" onClick={() => goTo(STEPS[stepIndex - 1].id)} disabled={saving}>
                <ArrowLeft className="size-4" /> Back
              </Button>
            )}
            {step === 'review' ? (
              <Button
                onClick={() => void save()}
                loading={saving}
                disabled={nothingToSave(plan) || reviewProblem !== null}
                title={reviewProblem ?? undefined}
              >
                Save changes
              </Button>
            ) : (
              <Button onClick={next} disabled={step === 'agent' && agentIssue.problem !== null}>
                Next <ArrowRight className="size-4" />
              </Button>
            )}
          </div>
        </Card>
      </MultiStepWizard>

      {moveTarget && (
        <MoveEstateModal
          routeId={route.id}
          routeName={route.name}
          estate={moveTarget}
          onClose={() => setMoveTarget(null)}
          onConfirm={() => {
            setStops((s) => [...s, toDraftStop(moveTarget, route.id)])
            setMoveTarget(null)
          }}
        />
      )}
    </>
  )
}

function EstatePickRow({
  estate,
  routeId,
  onPick,
  disabled,
  noLocation = false,
  canEditEstates = false,
}: {
  estate: MapEstate
  routeId: number
  onPick: (e: MapEstate) => void
  disabled?: boolean
  /** in the "No location" list: says so, and links to the estate's form for someone who may edit it */
  noLocation?: boolean
  canEditEstates?: boolean
}) {
  const elsewhere = estate.routeId !== null && estate.routeId !== routeId
  return (
    <li className="flex items-center gap-2 rounded-[var(--radius-md)] border border-border px-2 py-1.5">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm text-text-heading">{estate.name}</p>
        <p className="truncate text-xs text-text-muted">
          {estate.estateNo}
          {estate.ownerName ? ` · ${estate.ownerName}` : ''} · {elsewhere ? `on ${estate.routeName}` : 'on no route'}
        </p>
        {noLocation && <NoLocation estateNo={estate.estateNo} estateName={estate.name} canEdit={canEditEstates} />}
      </div>
      <Button size="sm" variant="secondary" onClick={() => onPick(estate)} disabled={disabled}>
        {elsewhere ? 'Move here' : 'Add'}
      </Button>
    </li>
  )
}

/* ── Review ─────────────────────────────────────────────────────────── */

export function ReviewStep({
  route,
  plan,
  stops,
  agents,
  details,
  moveReason,
  onMoveReason,
}: {
  route: RouteDetail
  plan: SavePlan
  stops: DraftStop[]
  agents: EditorAgent[] | undefined
  details: DetailsDraft
  moveReason: string
  onMoveReason: (reason: string) => void
}) {
  const d = diffStops(
    route.stops.map((s) => s.estateId),
    stops.map((s) => s.estateId),
  )
  const moved = stops.filter((s) => s.movedFrom)
  const added = stops.filter((s) => !s.saved && !s.movedFrom)
  const picked = plan.agent ? agents?.find((a) => a.agentId === plan.agent!.agentId) : undefined
  const current = route.nextAgent ?? route.agent
  if (nothingToSave(plan)) {
    return <p className="text-sm text-text-muted">Nothing has changed yet. Go back to a step to make a change.</p>
  }
  return (
    <div className="flex max-w-2xl flex-col gap-4 text-sm">
      {route.collectingToday && (plan.stops || plan.agent) && (
        <p className="flex gap-2 rounded-[var(--radius-md)] bg-warning-bg px-3 py-2 text-warning-fg">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          Collection has started on this route today, so stop and agent changes apply from tomorrow.
        </p>
      )}
      {plan.details && (
        <section>
          <h3 className="font-semibold text-text-heading">Details</h3>
          <ul className="mt-1 list-disc pl-5">
            {plan.details.name !== undefined && <li>Name: {route.name} → {plan.details.name}</li>}
            {plan.details.code !== undefined && <li>Code: {route.code} → {plan.details.code}</li>}
            {plan.details.area !== undefined && <li>Area: {route.area || 'none'} → {plan.details.area || 'none'}</li>}
            {plan.details.weekdays !== undefined && (
              <li>
                Collection days: {formatDays(route.weekdays)} → {formatDays(details.weekdays)}
              </li>
            )}
          </ul>
        </section>
      )}
      {plan.stops && (
        <section>
          <h3 className="font-semibold text-text-heading">Stops ({stops.length})</h3>
          <ul className="mt-1 list-disc pl-5">
            {added.length > 0 && <li>Added: {added.map((s) => s.name).join(', ')}</li>}
            {moved.map((s) => (
              <li key={s.estateId}>
                Moved here from {s.movedFrom!.routeName}: {s.name}
              </li>
            ))}
            {d.reordered && <li>The visiting order changed.</li>}
          </ul>
          <ol className="mt-2 list-decimal pl-5 text-text-muted">
            {stops.map((s) => (
              <li key={s.estateId}>{s.name}</li>
            ))}
          </ol>
          {plan.stops.confirmMoves && (
            <div className="mt-3">
              <Textarea
                label="Why are these estates moving?"
                required
                rows={2}
                maxLength={500}
                value={moveReason}
                onChange={(e) => onMoveReason(e.target.value)}
                hint={
                  moved.length > 1
                    ? `Saved with each of the ${moved.length} moved estates’ history.`
                    : 'Saved with the moved estate’s history.'
                }
                placeholder="e.g. Closer to this route’s other stops"
              />
            </div>
          )}
        </section>
      )}
      {plan.agent && (
        <section>
          <h3 className="font-semibold text-text-heading">Agent</h3>
          <p className="mt-1">
            {current ? `${current.name} → ` : ''}
            {picked?.name ?? `Agent ${plan.agent.agentId}`}
            {plan.agent.reason ? `. Reason: ${plan.agent.reason}` : ''}
          </p>
        </section>
      )}
    </div>
  )
}
