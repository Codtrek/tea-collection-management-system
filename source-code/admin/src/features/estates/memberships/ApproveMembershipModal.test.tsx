import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { ApproveMembershipModal } from './MembershipDecisionModals'
import type { ApprovalOptions, MembershipRequestRow } from './types'

// render the modal inline (no portal) so its fields can be read as HTML
vi.mock('@/components/ui/Modal', () => ({
  Modal: ({ children, footer }: { children: ReactNode; footer?: ReactNode }) => (
    <div>
      {children}
      {footer}
    </div>
  ),
}))

describe('approving an estate: the route list', () => {
  it('lists exactly the routes the server offers (this factory’s active routes, empty ones included)', () => {
    const options: ApprovalOptions = {
      routes: [
        { id: 7, name: 'Hill Side' },
        { id: 1, name: 'Route 1' },
      ],
      nextSupplierNo: 'S-0042',
      reapplyWaitDays: 30,
    }
    const html = renderToStaticMarkup(
      <ApproveMembershipModal
        request={{ estateName: 'Estate 21', estateId: 'EST-0021', hasBankDetails: true } as MembershipRequestRow}
        options={options}
        loading={false}
        onClose={() => {}}
        onConfirm={() => {}}
      />,
    )
    const offered = [...html.matchAll(/<option value="(\d+)"[^>]*>([^<]+)</g)].map((m) => [m[1], m[2]])
    expect(offered).toEqual([
      ['7', 'Hill Side'],
      ['1', 'Route 1'],
    ])
  })
})
