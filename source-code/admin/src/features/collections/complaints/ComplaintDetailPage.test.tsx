import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ComplaintDetailPage } from './ComplaintDetailPage'
import type { Complaint, FertilizerComplaint, WeightComplaint } from './types'

vi.mock('@/components/ui/Toast', () => ({ useToast: () => ({ toast: vi.fn() }) }))
vi.mock('@/services/complaints', () => ({ get: vi.fn(() => new Promise(() => undefined)) }))

const complaint: WeightComplaint = {
  kind: 'weight',
  id: 'C-4',
  status: 'open',
  raisedAt: '2026-12-29T06:30:00.000Z',
  raisedBy: 'system',
  raisedByName: 'S. Fernando',
  delivery: { id: 'GV-2026-0001', date: '2026-12-29', estateId: 1, estateName: 'Green Valley Estate', status: 'Confirmed', graded: true },
  estateKg: 150,
  factoryKg: 120,
  diffKg: -30,
  diffPct: 20,
  description: 'Estate weight 150 kg vs factory graded total 120 kg (20.0% apart).',
  tolerancePct: 5,
  overTolerance: true,
  photos: [],
  history: [{ at: '2026-12-29T06:30:00.000Z', kind: 'raised-system', by: 'S. Fernando', role: 'Officer', note: null }],
  canAcknowledge: true,
  canResolve: { allowed: true, reason: null, who: ['A. Bandara', 'P. Wickrama'] },
}

function render(c: Complaint) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(['complaint', c.id], c)
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/collections/complaints/${c.id}`]}>
        <Routes>
          <Route path="/collections/complaints/:id" element={<ComplaintDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
}

describe('weight complaint page', () => {
  it('shows both weights, the difference, the tolerance, the delivery and the history', () => {
    const text = render(complaint)
    expect(text).toContain('Weight complaint C-4')
    expect(text).toContain('Estate weight 150')
    expect(text).toContain('Factory weight 120')
    expect(text).toContain('−30 kg')
    expect(text).toContain('20% of the estate weight')
    expect(text).toContain('Allowed tolerance 5%')
    expect(text).toContain('this delivery is outside it')
    expect(text).toContain('GV-2026-0001')
    expect(text).toContain('correct the grading on the delivery')
    expect(text).toContain('Raised by grading')
    expect(text).toContain('Agent collection photo Not captured yet')
  })

  it('offers Acknowledge and Resolve to someone who may', () => {
    const text = render(complaint)
    expect(text).toContain('Acknowledge')
    expect(text).toContain('Resolve')
    expect(text).not.toContain('You can’t resolve this complaint')
  })

  it('says why someone can’t resolve it, and who can', () => {
    const text = render({
      ...complaint,
      canResolve: {
        allowed: false,
        reason: 'You graded this delivery, so someone else must resolve it.',
        who: ['A. Bandara', 'P. Wickrama'],
      },
    })
    expect(text).toContain('You can’t resolve this complaint. You graded this delivery, so someone else must resolve it.')
    expect(text).toContain('It can be resolved by: A. Bandara, P. Wickrama.')
    expect(text).not.toMatch(/ Resolve (?!this|d)/)
  })

  it('Collections edit can acknowledge but not resolve; the page names the approvers', () => {
    const text = render({
      ...complaint,
      canAcknowledge: true,
      canResolve: {
        allowed: false,
        reason: 'Resolving needs Collections approve permission.',
        who: ['A. Bandara'],
      },
    })
    expect(text).toContain('Acknowledge')
    expect(text).toContain('You can’t resolve this complaint. Resolving needs Collections approve permission.')
    expect(text).toContain('It can be resolved by: A. Bandara.')
    expect(text).not.toMatch(/ Resolve (?!this|d)/)
  })

  it('when nobody else can resolve it, it says which permission to give', () => {
    const text = render({
      ...complaint,
      canResolve: {
        allowed: false,
        reason: 'You raised this complaint, so someone else must resolve it.',
        who: [],
      },
    })
    expect(text).toContain('an Administrator can give a role Collections approve in Users & Roles.')
  })

  it('a resolved complaint has no actions and shows the note', () => {
    const text = render({
      ...complaint,
      status: 'resolved',
      canAcknowledge: false,
      canResolve: { allowed: false, reason: 'This complaint is resolved.', who: [] },
      history: [
        ...complaint.history,
        { at: '2026-12-30T04:00:00.000Z', kind: 'resolved', by: 'A. Bandara', role: 'Administrator', note: 'Wet leaf; weights stay.' },
      ],
    })
    expect(text).toContain('Resolved by A. Bandara (Administrator)')
    expect(text).toContain('“Wet leaf; weights stay.”')
    expect(text).not.toContain('Acknowledge')
    expect(text).not.toContain('You can’t resolve')
  })
})

const part = {
  attemptNo: 2,
  scheduledDate: '2026-12-28',
  outcome: 'delivered' as const,
  deliveredKg: 30,
  recordedAt: '2026-12-28T05:00:00.000Z',
  agentName: 'N. Perera',
  handoverBy: 'K. Silva',
  handoverAt: '2026-12-28T02:00:00.000Z',
  handoverKg: 30,
  ownerName: 'Sandaru',
  ownerConfirmedAt: '2026-12-28T05:00:00.000Z',
}

const fertilizer: FertilizerComplaint = {
  kind: 'fertilizer',
  id: 'C-9',
  status: 'open',
  raisedAt: '2026-12-29T03:00:00.000Z',
  raisedBy: 'person',
  raisedByName: 'Sandaru',
  estate: { id: 1, name: 'Sandaru Tea Estate' },
  request: {
    id: 'FR-2026-0014',
    item: 'Urea Fertilizer',
    deliveredKg: 50,
    deliveredOn: '2026-12-28',
    status: 'Delivered',
    quantityKg: 50,
    approvedKg: 50,
    ratePerKg: 90,
    chargedRs: 4500,
    paymentMethod: 'deduct',
  },
  description: 'Two bags were wet and caked.',
  part,
  parts: [{ ...part, attemptNo: 1, scheduledDate: '2026-12-27', outcome: 'partial', deliveredKg: 20 }, part],
  history: [{ at: '2026-12-29T03:00:00.000Z', kind: 'raised-person', by: 'Sandaru', role: 'Estate Owner', note: null }],
  canAcknowledge: true,
  canResolve: { allowed: true, reason: null, who: ['A. Bandara'] },
}

describe('fertilizer complaint page', () => {
  it('shows the request, the delivered part, the agent, the handover and the owner confirmation', () => {
    const text = render(fertilizer)
    expect(text).toContain('Fertilizer complaint C-9')
    expect(text).toContain('Item Urea Fertilizer')
    expect(text).toContain('Approved 50')
    expect(text).toContain('Delivered 50')
    expect(text).toContain('Deduct from tea payment')
    expect(text).toContain('FR-2026-0014')
    expect(text).toContain('Agent N. Perera')
    expect(text).toContain('Handed over by K. Silva')
    expect(text).toContain('Owner confirmed Sandaru')
    expect(text).toContain('Attempt 1')
    expect(text).toContain('Partly delivered')
    expect(text).toContain('fix it on the request')
    expect(text).toContain('Resolving changes no stock, charge or payment.')
    expect(text).not.toContain('Estate weight')
    expect(text).not.toContain('Photos')
  })

  it('says why the agent can’t resolve it and names the Fertilizer permission', () => {
    const text = render({
      ...fertilizer,
      canResolve: { allowed: false, reason: 'You delivered this fertilizer, so someone else must resolve it.', who: [] },
    })
    expect(text).toContain('You can’t resolve this complaint. You delivered this fertilizer, so someone else must resolve it.')
    expect(text).toContain('an Administrator can give a role Fertilizer approve in Users & Roles.')
  })

  it('without a delivered part it says so', () => {
    const text = render({ ...fertilizer, part: null, parts: [] })
    expect(text).toContain('No delivered part is recorded.')
  })

  it('shows the charge, or that none is recorded', () => {
    expect(render(fertilizer)).toMatch(/Charged Rs\.? ?4,500/)
    const none = render({ ...fertilizer, request: { ...fertilizer.request, chargedRs: 0, paymentMethod: 'cash' } })
    expect(none).toContain('no charge recorded · Cash')
  })
})
