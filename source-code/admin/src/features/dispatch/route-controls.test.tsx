import { describe, expect, it } from 'vitest'
import { htmlOf, textOf } from '@/features/routes/test-render'
import { ReassignScope } from './ReassignRouteModal'
import { WeeklyPattern } from './RouteScheduleModal'

const noop = () => {}

/*
  Routes-Addendum §7: a route's weekly days and its permanent agent need routes: Edit, on the
  Dispatch board too. Without it the controls are not there at all (hidden, never greyed out).
*/
describe('Dispatch board controls that change a route', () => {
  it('"From now on" is offered only with routes: Edit', () => {
    const withRoutes = textOf(<ReassignScope scope="today" onChange={noop} canChangeRoutes />)
    expect(withRoutes).toContain('Today only')
    expect(withRoutes).toContain('From now on')

    const without = htmlOf(<ReassignScope scope="today" onChange={noop} canChangeRoutes={false} />)
    expect(without).toContain('Today only')
    expect(without).not.toContain('From now on')
    expect(without).not.toContain('disabled')
    expect(without).toContain('Lasting changes to a route’s agent are made in Routes.')
  })

  it('the weekly pattern can be changed only with routes: Edit; otherwise it is plain text', () => {
    const editable = htmlOf(
      <WeeklyPattern saved={[2, 6]} weekdays={[2, 6]} onChange={noop} canChangeRoutes saving={false} onSave={noop} />,
    )
    expect(editable).toContain('aria-pressed')
    expect(editable).toContain('Save pattern')

    const readOnly = htmlOf(
      <WeeklyPattern saved={[2, 6]} weekdays={[2, 6]} onChange={noop} canChangeRoutes={false} saving={false} onSave={noop} />,
    )
    expect(readOnly).not.toContain('<button')
    expect(readOnly).not.toContain('Save pattern')
    expect(textOf(<WeeklyPattern saved={[2, 6]} weekdays={[2, 6]} onChange={noop} canChangeRoutes={false} saving={false} onSave={noop} />)).toContain(
      'Runs on Tue, Sat',
    )
  })
})
