import { describe, expect, it } from 'vitest'
import { htmlOf } from '@/features/routes/test-render'
import { PaymentCard } from './RequestDetailPage'
import type { FertilizerRequestDetail } from './types'

const noop = () => {}
const LOCKED = "The payment method can't be changed after pickup."

function request(paymentMethodLock: string | null, status = 'Ready for dispatch') {
  return {
    status,
    paymentMethodLock,
    payment: { method: 'cash', amountOwedRs: 0, recoveredRs: 0, paidRs: 0, outstandingRs: 0, status: 'Not due' },
    charges: [],
    payments: [],
  } as unknown as FertilizerRequestDetail
}

/* Decision 4: the payment method may change until pickup. The server says why it can't any more. */
describe('PaymentCard', () => {
  it('before pickup an officer can choose the method', () => {
    const html = htmlOf(<PaymentCard r={request(null)} canEdit onRecord={noop} onMethod={noop} busy={false} />)
    expect(html).toContain('<select')
    expect(html).not.toContain(LOCKED)
  })

  it('after pickup it is read-only, with the same reason the server gives', () => {
    const html = htmlOf(<PaymentCard r={request(LOCKED, 'Picked up')} canEdit onRecord={noop} onMethod={noop} busy={false} />)
    expect(html).not.toContain('<select')
    expect(html).toContain('Cash')
    expect(html).toContain(LOCKED.replace("'", '&#x27;'))
  })

  it('someone who can only view sees the method without a reason to act on', () => {
    const html = htmlOf(<PaymentCard r={request(LOCKED, 'Picked up')} canEdit={false} onRecord={noop} onMethod={noop} busy={false} />)
    expect(html).not.toContain('<select')
    expect(html).not.toContain('changed after pickup')
  })
})
