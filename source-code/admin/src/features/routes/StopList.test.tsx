import { describe, expect, it } from 'vitest'
import type { DraftStop } from './draft'
import { applyKey, applyMove } from './stop-list-logic'
import { StopList } from './StopList'
import { htmlOf, textOf } from './test-render'

const stop = (id: number, over: Partial<DraftStop> = {}): DraftStop => ({
  estateId: id,
  estateNo: `EST-00${id}`,
  name: `Estate ${id}`,
  ownerName: null,
  lat: 6.9,
  lng: 80.7,
  saved: true,
  movedFrom: null,
  ...over,
})
const list = [stop(11), stop(12), stop(13)]
const ids = (l: DraftStop[]) => l.map((s) => s.estateId)

describe('stop reorder', () => {
  it('a drop moves the stop and says where it went', () => {
    const m = applyMove(list, 0, 2)!
    expect(ids(m.list)).toEqual([12, 13, 11])
    expect(m.announce).toBe('Estate 11 moved to stop 3 of 3.')
    expect(applyMove(list, 1, 1)).toBeNull()
  })

  it('↑ ↓ Home End on a handle move it; other keys do nothing; the ends stay put', () => {
    expect(ids(applyKey(list, 1, 'ArrowUp')!.list)).toEqual([12, 11, 13])
    expect(ids(applyKey(list, 1, 'ArrowDown')!.list)).toEqual([11, 13, 12])
    expect(ids(applyKey(list, 2, 'Home')!.list)).toEqual([13, 11, 12])
    expect(applyKey(list, 0, 'End')!.announce).toBe('Estate 11 moved to stop 3 of 3.')
    expect(applyKey(list, 0, 'ArrowUp')).toBeNull()
    expect(applyKey(list, 2, 'ArrowDown')).toBeNull()
    expect(applyKey(list, 1, 'Enter')).toBeNull()
  })

  it('numbers the stops, flags no location, and only lets a new stop be taken back', () => {
    const stops = [stop(11), stop(12, { lat: null, lng: null }), stop(14, { saved: false, movedFrom: { routeId: 2, routeName: 'Route 2' } })]
    const text = textOf(<StopList stops={stops} onChange={() => {}} onUndo={() => {}} />)
    expect(text).toContain('1 Estate 11')
    expect(text).toContain('No location')
    expect(text).toContain('moving from Route 2')
    const html = htmlOf(<StopList stops={stops} onChange={() => {}} onUndo={() => {}} />)
    expect(html).not.toContain('Take Estate 11 off')
    expect(html).toContain('Take Estate 14 off this route again')
    expect(/<button[^>]*aria-label="Move Estate 11 up"[^>]*>/.exec(html)?.[0]).toContain('disabled=""')
    expect(/<button[^>]*aria-label="Move Estate 11 down"[^>]*>/.exec(html)?.[0]).not.toContain('disabled=""')
    expect(html).toContain('aria-live="polite"')
    expect(html).toContain('draggable="true"')
  })

  it('"No location" links to the estate form in a new tab, only for someone who may edit estates', () => {
    const stops = [stop(11), stop(12, { estateNo: 'EST-0012', lat: null, lng: null })]
    const canEdit = htmlOf(<StopList stops={stops} onChange={() => {}} canEditEstates />)
    const link = /<a[^>]*href="\/estates\/EST-0012\/edit"[^>]*>/.exec(canEdit)?.[0]
    expect(link).toContain('target="_blank"')
    expect(link).toContain('rel="noopener noreferrer"')
    expect(link).toContain('aria-label="No location: set the map location of Estate 12 (opens in a new tab)"')
    expect(canEdit.match(/\/edit"/g)).toHaveLength(1)
    const viewOnly = htmlOf(<StopList stops={stops} onChange={() => {}} />)
    expect(viewOnly).not.toContain('/estates/EST-0012/edit')
    expect(textOf(<StopList stops={stops} onChange={() => {}} />)).toContain('No location')
  })

  it('a locked list can\'t be dragged', () => {
    expect(htmlOf(<StopList stops={list} onChange={() => {}} disabled />)).toContain('draggable="false"')
  })
})
