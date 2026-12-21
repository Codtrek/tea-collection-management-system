import { describe, expect, it } from 'vitest'
import { moveConfirmState } from './move-confirm'
import { MoveEstateSummary } from './MoveEstateModal'
import { textOf } from './test-render'
import type { MovePreview } from './types'

const preview: MovePreview = {
  routeId: 1,
  effectiveDate: '2026-12-21',
  ownerNextCollectionDay: '2026-12-22',
  estates: [
    {
      estateId: 21,
      estateNo: 'EST-0021',
      name: 'Estate 21',
      fromRoute: { id: 2, code: 'R2', name: 'Route 2' },
      records: [{ recordId: 'COL-2026-0412', date: '2026-12-21', status: 'approved' }],
      fertilizerRequests: [{ requestId: 'FR-2026-0031', item: 'T-750', qtyKg: 50, status: 'Approved' }],
      deliveries: [{ deliveryId: 9, requestId: 'FR-2026-0030', item: 'T-200', qtyKg: 25, scheduledDate: '2026-12-21', newDate: '2026-12-22' }],
      blocked: null,
    },
  ],
}

describe('move confirmation', () => {
  it('names the old route and lists the collections and deliveries that move, and the new day', () => {
    const text = textOf(<MoveEstateSummary preview={preview} routeName="Route 1" />)
    expect(text).toContain('Estate 21 (EST-0021) is on Route 2 now.')
    expect(text).toContain('COL-2026-0412 · 21 Dec 2026 · Approved')
    expect(text).toContain('FR-2026-0030 · T-200 25 kg · 21 Dec 2026')
    expect(text).toContain('22 Dec 2026')
    expect(text).toContain('FR-2026-0031 T-750')
    expect(text).toContain('The owner’s next collection day becomes 22 Dec 2026')
  })

  it('says so when nothing moves along', () => {
    const none = { ...preview, estates: [{ ...preview.estates[0], records: [], deliveries: [], fertilizerRequests: [] }] }
    expect(textOf(<MoveEstateSummary preview={none} routeName="Route 1" />)).toMatch(/move None\..*move None\./)
  })

  it('shows the server’s refusal and blocks confirm while fertilizer is with an agent', () => {
    const msg = 'Estate 21 has fertilizer with an agent (Picked up). Move it after that delivery.'
    const blocked = { ...preview, estates: [{ ...preview.estates[0], blocked: msg }] }
    expect(textOf(<MoveEstateSummary preview={blocked} routeName="Route 1" />)).toContain(msg)
    expect(moveConfirmState({ kind: 'ready', preview: blocked }, 'Closer')).toEqual({ disabled: true, why: msg })
  })

  it('needs a reason, and the preview, before it can be confirmed', () => {
    expect(moveConfirmState({ kind: 'loading' }, 'x').disabled).toBe(true)
    expect(moveConfirmState({ kind: 'error', message: 'No estate EST-0999.' }, 'x')).toEqual({ disabled: true, why: 'No estate EST-0999.' })
    expect(moveConfirmState({ kind: 'ready', preview }, '  ').why).toBe('Give a reason for moving the estate.')
    expect(moveConfirmState({ kind: 'ready', preview }, 'Closer')).toEqual({ disabled: false, why: null })
  })
})
