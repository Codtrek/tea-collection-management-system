import { describe, expect, it } from 'vitest'
import { toDraftStop } from './draft'
import { detailsOf, detailsPatch, nothingToSave, reviewIssue, savePlan, stepFromUrl } from './editor-logic'
import { ReviewStep } from './RouteEditorPage'
import { RouteDetailsForm } from './RouteDetailsForm'
import { htmlOf, textOf } from './test-render'
import type { MapEstate, RouteDetail } from './types'

const route: RouteDetail = {
  id: 7,
  code: 'HS',
  name: 'Hill Side',
  area: null,
  status: 'active',
  weekdays: [1, 4],
  estateCount: 2,
  agent: { agentId: 1, employeeId: 'EMP-0001', name: 'R. Senanayake', since: '2026-01-01', startsLater: false },
  nextAgent: null,
  pendingChangeDate: null,
  archivedAt: null,
  createdAt: '2026-12-21T03:00:00Z',
  stops: [11, 12].map((id, i) => ({
    estateId: id,
    estateNo: `EST-00${id}`,
    name: `Estate ${id}`,
    ownerName: null,
    location: 'Kandy',
    lat: 6.9,
    lng: 80.7,
    stopOrder: i + 1,
    selfDelivery: false,
  })),
  coverToday: null,
  history: [],
  pendingChange: null,
  collectingToday: false,
}
const est = (id: number, routeId: number | null, routeName: string | null = null): MapEstate => ({
  estateId: id,
  estateNo: `EST-00${id}`,
  name: `Estate ${id}`,
  ownerName: null,
  location: 'Kandy',
  supplierNo: null,
  lat: 6.9,
  lng: 80.7,
  routeId,
  routeCode: null,
  routeName,
  stopOrder: null,
})
const keep = { currentId: 1, pickedId: null, reason: '' }

describe('route editor', () => {
  it('a route with no estates opens at Estates; otherwise Details, unless the URL says', () => {
    expect(stepFromUrl(null, 0)).toBe('estates')
    expect(stepFromUrl(null, 3)).toBe('details')
    expect(stepFromUrl('agent', 0)).toBe('agent')
    expect(stepFromUrl('nonsense', 3)).toBe('details')
  })

  it('sends only what changed, in the server’s form', () => {
    const d = detailsOf(route)
    expect(detailsPatch(route, d)).toBeNull()
    expect(detailsPatch(route, { ...d, code: ' hs 2', weekdays: [4, 1, 3] })).toEqual({ code: 'HS-2', weekdays: [1, 3, 4] })
    expect(nothingToSave(savePlan(route, d, [toDraftStop(est(11, 7), 7), toDraftStop(est(12, 7), 7)], keep, ''))).toBe(true)
  })

  it('a move sends the whole list with confirmMoves and the one reason', () => {
    const stops = [toDraftStop(est(12, 7), 7), toDraftStop(est(11, 7), 7), toDraftStop(est(21, 2, 'Route 2'), 7), toDraftStop(est(15, null), 7)]
    const plan = savePlan(route, detailsOf(route), stops, keep, 'Closer')
    expect(plan.stops).toEqual({ estateIds: [12, 11, 21, 15], confirmMoves: true, reason: 'Closer' })
    expect(plan.details).toBeNull()
    expect(stops[3]).toMatchObject({ saved: false, movedFrom: null })
  })

  it('several moves share the one reason typed on Review, sent as typed, never joined', () => {
    const stops = [
      toDraftStop(est(11, 7), 7),
      toDraftStop(est(21, 2, 'Route 2'), 7),
      toDraftStop(est(31, 3, 'Route 3'), 7),
    ]
    const reason = 'Re-zoned; the bridge on the old road is closed'
    const plan = savePlan(route, detailsOf(route), stops, keep, reason)
    expect(plan.stops?.reason).toBe(reason)
    expect(reviewIssue(plan, '  ')).toBe('Say why these estates are moving.')
    expect(reviewIssue(plan, reason)).toBeNull()
    // a reorder with no move needs no reason
    const reorder = savePlan(route, detailsOf(route), [toDraftStop(est(12, 7), 7), toDraftStop(est(11, 7), 7)], keep, '')
    expect(reorder.stops).toEqual({ estateIds: [12, 11], confirmMoves: false })
    expect(reviewIssue(reorder, '')).toBeNull()
  })

  it('Review asks once why the estates are moving, and only when some are', () => {
    const stops = [toDraftStop(est(11, 7), 7), toDraftStop(est(21, 2, 'Route 2'), 7), toDraftStop(est(31, 3, 'Route 3'), 7)]
    const plan = savePlan(route, detailsOf(route), stops, keep, '')
    const props = { route, plan, stops, agents: [], details: detailsOf(route), moveReason: '', onMoveReason: () => {} }
    const text = textOf(<ReviewStep {...props} />)
    expect(text.match(/Why are these estates moving\?/g)).toHaveLength(1)
    expect(text).toContain('Moved here from Route 2: Estate 21')
    expect(text).toContain('Saved with each of the 2 moved estates’ history.')
    const reorderOnly = savePlan(route, detailsOf(route), [toDraftStop(est(12, 7), 7), toDraftStop(est(11, 7), 7)], keep, '')
    expect(textOf(<ReviewStep {...props} plan={reorderOnly} stops={[]} />)).not.toContain('Why are these estates moving')
  })

  it('an agent change is sent only when a different agent is picked', () => {
    expect(savePlan(route, detailsOf(route), [], { currentId: 1, pickedId: 1, reason: '' }, '').agent).toBeNull()
    expect(savePlan(route, detailsOf(route), [], { currentId: 1, pickedId: 4, reason: ' Leave ' }, '').agent).toEqual({ agentId: 4, reason: 'Leave' })
  })

  it('the details form shows its errors and the picked days', () => {
    const draft = { name: '', code: 'R_1', area: '', weekdays: [1] }
    const text = textOf(
      <RouteDetailsForm draft={draft} errors={{ name: 'Give the route a name.', code: 'A code is 1–20 letters, digits or dashes.' }} onChange={() => {}} isNew />,
    )
    expect(text).toContain('Give the route a name.')
    expect(text).toContain('A code is 1–20 letters, digits or dashes.')
    expect(textOf(<RouteDetailsForm draft={draft} errors={{}} onChange={() => {}} isNew />)).toContain('Leave it empty to get the next free code')
    const html = htmlOf(<RouteDetailsForm draft={draft} errors={{}} onChange={() => {}} isNew={false} />)
    expect(html).toMatch(/aria-pressed="true" aria-label="Monday"/)
    expect(html).toMatch(/aria-pressed="false" aria-label="Tuesday"/)
  })

  it('a new route starts with the suggested code, and it stays editable', () => {
    const draft = { name: '', code: 'R6', area: '', weekdays: [] }
    const html = htmlOf(<RouteDetailsForm draft={draft} errors={{}} onChange={() => {}} isNew suggestedCode="R6" />)
    expect(html).toContain('value="R6"')
    expect(html).not.toMatch(/value="R6"[^>]*(readonly|disabled)/)
    expect(textOf(<RouteDetailsForm draft={draft} errors={{}} onChange={() => {}} isNew suggestedCode="R6" />)).toContain(
      'The factory’s next free code. You can change it.',
    )
    // once the user types their own code, the hint no longer calls it the suggestion
    const own = { ...draft, code: 'HS-1' }
    expect(textOf(<RouteDetailsForm draft={own} errors={{}} onChange={() => {}} isNew suggestedCode="R6" />)).not.toContain('next free code. You')
  })
})
