import { lazy, Suspense, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Clock, Loader2, MapPinOff, RotateCcw, X } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { useToast } from '@/components/ui/Toast'
import { cn } from '@/lib/cn'
import { formatDate, formatDateTime } from '@/lib/format'
import * as membershipService from '@/services/estate-memberships'
import { AllowEarlyModal, ApproveMembershipModal, RejectMembershipModal } from './MembershipDecisionModals'
import { MEMBERSHIP_TONE, PAYOUT_LABEL } from './membership-filters'
import type { ApprovalOptions, MembershipRequestRow } from './types'

const PinMap = lazy(() =>
  import('@/features/admin/FactoryLocationPreview').then((m) => ({ default: m.FactoryLocationPreview })),
)

type Decision = 'approve' | 'reject' | 'early'

/*
  One request: who is asking, where the estate is, what this factory decided before, and the
  decision buttons for an approver. Phone: a bottom sheet · 768–1535px: over the table's top
  right · 1536px+: a column beside the table (the Agent Dispatch panel's layout).
*/
export function MembershipPanel({
  requestId,
  canDecide,
  options,
  onClose,
}: {
  requestId: number
  canDecide: boolean
  options: ApprovalOptions | undefined
  onClose: () => void
}) {
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const [deciding, setDeciding] = useState<Decision | null>(null)
  const { data: request, isPending, isError } = useQuery({
    queryKey: ['estate-memberships', 'detail', requestId],
    queryFn: () => membershipService.getMembership(requestId),
  })

  const done = (message: string) => {
    toast(`${message}, and recorded in the audit log`, 'success')
    setDeciding(null)
    void queryClient.invalidateQueries({ queryKey: ['estate-memberships'] })
    void queryClient.invalidateQueries({ queryKey: ['dashboard'] })
    void queryClient.invalidateQueries({ queryKey: ['estates'] })
  }
  const failed = (fallback: string) => (err: unknown) => toast(err instanceof Error ? err.message : fallback, 'danger')

  const approve = useMutation({
    mutationFn: (input: Parameters<typeof membershipService.approveMembership>[1]) =>
      membershipService.approveMembership(requestId, input),
    onSuccess: (r) => done(`${r.estateName} approved as supplier ${r.supplierNo ?? ''}`.trim()),
    onError: failed('Could not approve the request'),
  })
  const reject = useMutation({
    mutationFn: (reason: string) => membershipService.rejectMembership(requestId, reason),
    onSuccess: (r) => done(`${r.estateName} turned down`),
    onError: failed('Could not reject the request'),
  })
  const early = useMutation({
    mutationFn: (reason: string) => membershipService.allowEarlyRequest(requestId, reason),
    onSuccess: (r) => done(`${r.estateName} can ask again now`),
    onError: failed('Could not allow an early request'),
  })

  return (
    <aside
      aria-label={request ? `${request.estateName}: join request` : 'Join request'}
      className={cn(
        'fixed inset-x-0 bottom-0 z-[var(--z-overlay)] max-h-[60dvh] overflow-y-auto rounded-t-[var(--radius-lg)] border border-border bg-surface p-4 shadow-[var(--shadow-4)]',
        'md:absolute md:inset-x-auto md:bottom-auto md:right-3 md:top-3 md:max-h-[min(640px,calc(100dvh_-_6rem))] md:w-[380px] md:rounded-[var(--radius-lg)]',
        '2xl:static 2xl:z-auto 2xl:max-h-none 2xl:w-auto 2xl:shadow-none',
      )}
    >
      <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-border md:hidden" aria-hidden />
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="truncate text-base font-semibold text-text-heading">{request?.estateName ?? 'Join request'}</h2>
          {request && <p className="id text-xs text-text-muted">{request.estateId}</p>}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close details"
          className="flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-text-muted hover:bg-surface-hover hover:text-text"
        >
          <X className="size-4" />
        </button>
      </div>

      {isPending ? (
        <div className="flex justify-center py-10">
          <Loader2 className="size-5 animate-spin text-text-muted" aria-hidden />
        </div>
      ) : isError || !request ? (
        <p className="py-6 text-sm text-text-muted">This request couldn't be loaded. It may belong to another factory.</p>
      ) : (
        <PanelBody request={request} canDecide={canDecide} onDecide={setDeciding} />
      )}

      {request && deciding === 'approve' && (
        <ApproveMembershipModal
          request={request}
          options={options}
          loading={approve.isPending}
          onClose={() => setDeciding(null)}
          onConfirm={(input) => approve.mutate(input)}
        />
      )}
      {request && deciding === 'reject' && (
        <RejectMembershipModal
          request={request}
          waitDays={options?.reapplyWaitDays}
          loading={reject.isPending}
          onClose={() => setDeciding(null)}
          onConfirm={(reason) => reject.mutate(reason)}
        />
      )}
      {request && deciding === 'early' && (
        <AllowEarlyModal
          request={request}
          loading={early.isPending}
          onClose={() => setDeciding(null)}
          onConfirm={(reason) => early.mutate(reason)}
        />
      )}
    </aside>
  )
}

function PanelBody({
  request: r,
  canDecide,
  onDecide,
}: {
  request: MembershipRequestRow & { history: MembershipRequestRow[] }
  canDecide: boolean
  onDecide: (d: Decision) => void
}) {
  const point = r.lat !== null && r.lng !== null ? { lat: r.lat, lng: r.lng } : null
  return (
    <>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <StatusBadge tone={MEMBERSHIP_TONE[r.status]}>{r.statusLabel}</StatusBadge>
        <span className="text-xs text-text-muted">Asked {formatDate(r.requestedAt)}</span>
      </div>

      {canDecide && r.status === 'pending' && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" onClick={() => onDecide('approve')}>
            <Check className="size-4" /> Approve
          </Button>
          <Button size="sm" variant="secondary" onClick={() => onDecide('reject')}>
            <X className="size-4" /> Reject
          </Button>
        </div>
      )}
      {canDecide && r.status === 'rejected' && r.waiting && (
        <div className="mt-3">
          <Button size="sm" variant="secondary" onClick={() => onDecide('early')}>
            <RotateCcw className="size-4" /> Allow early re-request
          </Button>
        </div>
      )}

      <Section title="Estate">
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
          <Row label="Owner">{r.ownerName || '—'}</Row>
          <Row label="Phone">
            <span className="tabular-nums">{r.ownerPhone || '—'}</span>
          </Row>
          <Row label="Address">{r.address || r.location || '—'}</Row>
          <Row label="Area">
            <span className="tabular-nums">{r.areaAcres !== null ? `${r.areaAcres} acres` : 'Not given'}</span>
          </Row>
          <Row label="Registered">{r.registeredOn ? formatDate(r.registeredOn) : '—'}</Row>
          <Row label="Bank details">{r.hasBankDetails ? 'On file' : 'Not on file'}</Row>
        </dl>
      </Section>

      <Section title="Location">
        {point ? (
          <Suspense
            fallback={
              <div className="flex h-48 items-center justify-center">
                <Loader2 className="size-5 animate-spin text-text-muted" aria-hidden />
              </div>
            }
          >
            <PinMap point={point} label={r.estateName} ariaLabel={`Map of ${r.estateName}`} />
          </Suspense>
        ) : (
          <div className="flex items-center gap-2 rounded-[var(--radius-md)] border border-dashed border-border px-3 py-4 text-sm text-text-muted">
            <MapPinOff className="size-4 shrink-0" aria-hidden />
            No location on file. Check the address with the owner.
          </div>
        )}
      </Section>

      {r.status !== 'pending' && (
        <Section title="Decision">
          <Decided r={r} />
        </Section>
      )}

      <Section title="Earlier with this factory">
        {r.history.length === 0 ? (
          <p className="text-sm text-text-muted">No earlier requests.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {r.history.map((h) => (
              <li key={h.id} className="rounded-[var(--radius-md)] border border-border px-3 py-2 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <StatusBadge tone={MEMBERSHIP_TONE[h.status]}>{h.statusLabel}</StatusBadge>
                  <span className="text-xs text-text-muted">Asked {formatDate(h.requestedAt)}</span>
                </div>
                {h.reason && <p className="mt-1 text-xs text-text-muted">{h.reason}</p>}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  )
}

function Decided({ r }: { r: MembershipRequestRow }) {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
      {r.decidedByName && <Row label="By">{r.decidedByName}</Row>}
      {r.decidedAt && <Row label="On">{formatDateTime(r.decidedAt)}</Row>}
      {(r.status === 'approved' || r.status === 'suspended') && (
        <>
          <Row label="Route">{r.routeName ?? '—'}</Row>
          <Row label="Supplier no.">
            <span className="id">{r.supplierNo ?? '—'}</span>
          </Row>
          <Row label="Payout">{r.payoutMethod ? PAYOUT_LABEL[r.payoutMethod] : '—'}</Row>
        </>
      )}
      {r.reason && <Row label="Reason">{r.reason}</Row>}
      {r.status === 'rejected' && (
        <Row label="Ask again">
          {r.waiting && r.reapplyAfter ? (
            <span className="inline-flex items-center gap-1">
              <Clock className="size-3.5" aria-hidden /> from {formatDate(r.reapplyAfter)}
            </span>
          ) : (
            'Can ask again now'
          )}
        </Row>
      )}
    </dl>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-4 border-t border-border pt-3">
      <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-text-muted">{title}</h3>
      {children}
    </section>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-text-muted">{label}</dt>
      <dd className="min-w-0 break-words text-text">{children}</dd>
    </>
  )
}
