import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, CheckCheck, Eye, Info, Loader2, Package, Scale } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { PhotoEvidenceGallery } from '@/components/patterns/PhotoEvidenceGallery'
import { LightConfirmModal } from '@/components/patterns/LightConfirmModal'
import { ErrorState } from '@/components/data/ErrorState'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { Button } from '@/components/ui/Button'
import { Textarea } from '@/components/ui/Textarea'
import { useToast } from '@/components/ui/Toast'
import * as complaintsService from '@/services/complaints'
import { formatCurrency, formatDate, formatDateTime, formatWeight } from '@/lib/format'
import { PAYMENT_METHOD_LABEL } from '@/features/fertilizer/status'
import type { PaymentMethod } from '@/features/fertilizer/types'
import { cn } from '@/lib/cn'
import { KIND_LABEL, STATUS_LABEL, STATUS_TONE, historyBy, historyLabel, signedKg } from './complaint-view'
import type { Complaint, FertilizerComplaint, FertilizerComplaintPart, WeightComplaint } from './types'

const NOTE_MIN = 3

/*
  One complaint (#208). Weight: both weights, the gap against the tolerance, the delivery's photos.
  Fertilizer: the request, its delivery parts, who handed it over and delivered it, and the owner's
  confirmation. Both: the history; acknowledge, then resolve with a note. Resolving never changes a
  weight, stock, a charge or a payment: those are fixed on the delivery or the request page.
*/
export function ComplaintDetailPage() {
  const { id } = useParams()
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const [acknowledging, setAcknowledging] = useState(false)
  const [resolving, setResolving] = useState(false)
  const [note, setNote] = useState('')

  const { data: c, isPending, isError, refetch } = useQuery({
    queryKey: ['complaint', id],
    queryFn: () => complaintsService.get(id!),
    enabled: !!id,
  })

  const done = (message: string) => (updated: Complaint) => {
    queryClient.setQueryData(['complaint', id], updated)
    void queryClient.invalidateQueries({ queryKey: ['complaints'] })
    if (updated.kind === 'weight') void queryClient.invalidateQueries({ queryKey: ['collection', updated.delivery.id] })
    else void queryClient.invalidateQueries({ queryKey: ['fertilizer', 'requests', updated.request.id] })
    void queryClient.invalidateQueries({ queryKey: ['dashboard'] })
    toast(message)
  }
  const fail = (fallback: string) => (err: unknown) => toast(err instanceof Error ? err.message : fallback, 'danger')

  const acknowledge = useMutation({
    mutationFn: () => complaintsService.acknowledge(id!),
    onSuccess: (u) => {
      setAcknowledging(false)
      done('Complaint acknowledged')(u)
    },
    onError: fail('Could not acknowledge the complaint'),
  })
  const resolve = useMutation({
    mutationFn: () => complaintsService.resolve(id!, note.trim()),
    onSuccess: (u) => {
      setResolving(false)
      setNote('')
      done('Complaint resolved — the estate owner is told')(u)
    },
    onError: fail('Could not resolve the complaint'),
  })

  if (isPending) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="size-6 animate-spin text-text-muted" aria-hidden />
      </div>
    )
  }
  if (isError || !c) {
    return <ErrorState title="Complaint not found" description={`No complaint “${id}”.`} onRetry={() => void refetch()} />
  }

  const open = c.status !== 'resolved'
  const blocked = open && !c.canResolve.allowed
  const moduleName = c.kind === 'weight' ? 'Collections' : 'Fertilizer'

  return (
    <div>
      <PageHeader
        title={`${KIND_LABEL[c.kind]} complaint ${c.id}`}
        breadcrumb={[
          { label: 'Home', to: '/dashboard' },
          { label: 'Complaints', to: '/collections/complaints' },
          { label: c.id },
        ]}
        actions={
          open ? (
            <>
              {c.canAcknowledge && (
                <Button variant="secondary" onClick={() => setAcknowledging(true)}>
                  <Eye className="size-4" /> Acknowledge
                </Button>
              )}
              {c.canResolve.allowed && (
                <Button onClick={() => setResolving(true)}>
                  <CheckCheck className="size-4" /> Resolve
                </Button>
              )}
            </>
          ) : undefined
        }
      />

      {/* Header card: what is wrong, in numbers */}
      <div className="mb-4 rounded-[var(--radius-lg)] bg-surface p-6 shadow-[var(--shadow-1)]">
        <div className="flex flex-wrap items-start gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge tone={STATUS_TONE[c.status]}>{STATUS_LABEL[c.status]}</StatusBadge>
              <span className="text-xs text-text-muted">
                Raised {formatDateTime(c.raisedAt)} {c.raisedBy === 'system' ? 'by grading' : `by ${c.raisedByName}`}
              </span>
            </div>
            {c.description && <p className="mt-3 max-w-prose text-sm text-text">{c.description}</p>}
          </div>
        </div>

        {c.kind === 'weight' ? <WeightFigures c={c} /> : <FertilizerFigures c={c} />}
      </div>

      {blocked && (
        <div
          role="note"
          className="mb-4 flex items-start gap-2.5 rounded-[var(--radius-md)] border border-border bg-surface p-3.5 text-sm text-text"
        >
          <Info className="mt-0.5 size-4 shrink-0 text-text-muted" aria-hidden />
          <p>
            <strong>You can’t resolve this complaint.</strong> {c.canResolve.reason}{' '}
            {c.canResolve.who.length > 0 ? (
              <>It can be resolved by: {c.canResolve.who.join(', ')}.</>
            ) : (
              <>
                Nobody else in this factory can resolve it yet: an Administrator can give a role {moduleName} approve in Users &amp;
                Roles.
              </>
            )}
          </p>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
        {c.kind === 'weight' ? <WeightBody c={c} /> : <FertilizerBody c={c} />}

        <section className="rounded-[var(--radius-lg)] border border-border bg-surface p-5">
          <h3 className="mb-4 text-[13px] font-semibold text-text-heading">History</h3>
          <ol className="flex flex-col">
            {c.history.map((e, i) => {
              const last = i === c.history.length - 1
              return (
                <li key={`${e.kind}-${e.at}-${i}`} className="relative flex gap-3 pb-5 last:pb-0">
                  {!last && <span aria-hidden className="absolute left-[11px] top-6 h-[calc(100%-14px)] w-0.5 rounded bg-primary/40" />}
                  <span className="z-10 flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-white">
                    <Check className="size-3.5" strokeWidth={3} aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-text">
                      {historyLabel(e)} <span className="font-normal text-text-muted">{historyBy(e)}</span>
                    </p>
                    <p className="tabular text-xs text-text-muted">{formatDateTime(e.at)}</p>
                    {e.note && <p className="mt-1 text-sm text-text">“{e.note}”</p>}
                  </div>
                </li>
              )
            })}
          </ol>
        </section>
      </div>

      <LightConfirmModal
        open={acknowledging}
        onClose={() => setAcknowledging(false)}
        onConfirm={() => acknowledge.mutate()}
        loading={acknowledge.isPending}
        title="Acknowledge complaint"
        confirmLabel="Acknowledge"
        message={<>Marks {c.id} as being looked into. It stays open until someone resolves it with a note.</>}
      />

      <LightConfirmModal
        open={resolving}
        onClose={() => {
          setResolving(false)
          setNote('')
        }}
        onConfirm={() => resolve.mutate()}
        loading={resolve.isPending}
        confirmDisabled={note.trim().length < NOTE_MIN}
        title={`Resolve ${c.id}`}
        confirmLabel="Resolve"
        message={
          c.kind === 'weight' ? (
            <>
              No weight or payment changes. The estate owner gets a notice that it was resolved. If the weight is wrong,
              request a grading correction on the delivery first.
            </>
          ) : (
            <>
              No stock, charge or payment changes. The estate owner gets a notice that it was resolved. If stock, the charge
              or a payment is wrong, fix it on request {c.request.id} first.
            </>
          )
        }
      >
        <Textarea
          label="What was found and done (required)"
          rows={3}
          maxLength={1000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </LightConfirmModal>
    </div>
  )
}

function WeightFigures({ c }: { c: WeightComplaint }) {
  return (
    <dl className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Figure label="Estate weight" value={formatWeight(c.estateKg)} note="weighed by the agent at the estate" />
      <Figure label="Factory weight" value={formatWeight(c.factoryKg)} note="graded total at the factory" />
      <Figure
        label="Difference"
        value={signedKg(c.diffKg)}
        note={c.diffPct !== null ? `${c.diffPct}% of the estate weight` : 'no estate weight'}
        tone={c.overTolerance ? 'danger' : 'default'}
      />
      <Figure
        label="Allowed tolerance"
        value={`${c.tolerancePct}%`}
        note={c.overTolerance ? 'this delivery is outside it' : 'this delivery is within it'}
      />
    </dl>
  )
}

function FertilizerFigures({ c }: { c: FertilizerComplaint }) {
  const r = c.request
  return (
    <dl className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Figure label="Item" value={r.item} note={`requested ${formatWeight(r.quantityKg)}`} />
      <Figure
        label="Approved"
        value={r.approvedKg !== null ? formatWeight(r.approvedKg) : '—'}
        note={r.ratePerKg !== null ? `${formatCurrency(r.ratePerKg)} per kg` : 'no rate yet'}
      />
      <Figure label="Delivered" value={formatWeight(r.deliveredKg)} note={r.deliveredOn ? `last part ${formatDate(r.deliveredOn)}` : 'no delivery recorded'} />
      <Figure
        label="Charged"
        value={r.chargedRs > 0 ? formatCurrency(r.chargedRs) : '—'}
        note={r.chargedRs > 0 ? methodLabel(r.paymentMethod) : `no charge recorded · ${methodLabel(r.paymentMethod)}`}
      />
    </dl>
  )
}

function methodLabel(m: string): string {
  return PAYMENT_METHOD_LABEL[m as PaymentMethod] ?? m
}

function WeightBody({ c }: { c: WeightComplaint }) {
  return (
          <div className="flex flex-col gap-4">
            <section className="rounded-[var(--radius-lg)] border border-border bg-surface p-5">
              <h3 className="mb-3 text-[13px] font-semibold text-text-heading">Delivery</h3>
              <dl className="grid gap-x-8 gap-y-2.5 sm:grid-cols-2">
                <InfoRow label="Delivery">
                  <Link to={`/collections/${encodeURIComponent(c.delivery.id)}`} className="id font-medium text-primary underline-offset-2 hover:underline">
                    {c.delivery.id}
                  </Link>
                </InfoRow>
                <InfoRow label="Estate">{c.delivery.estateName}</InfoRow>
                <InfoRow label="Delivery date">{formatDate(c.delivery.date)}</InfoRow>
                <InfoRow label="Status">{c.delivery.status}</InfoRow>
              </dl>
              <p className="mt-4 flex items-start gap-2 border-t border-border pt-3 text-xs text-text-muted">
                <Scale className="mt-px size-3.5 shrink-0" aria-hidden />
                <span>
                  Resolving changes no weight and no payment. If the weight is wrong,{' '}
                  <Link to={`/collections/${encodeURIComponent(c.delivery.id)}`} className="font-medium text-primary underline-offset-2 hover:underline">
                    correct the grading on the delivery
                  </Link>{' '}
                  first.
                </span>
              </p>
            </section>

            <section className="rounded-[var(--radius-lg)] border border-border bg-surface p-5">
              <h3 className="mb-3 text-[13px] font-semibold text-text-heading">Photos</h3>
              <PhotoEvidenceGallery photos={c.photos} />
            </section>
          </div>
  )
}

const OUTCOME_LABEL: Record<NonNullable<FertilizerComplaintPart['outcome']>, string> = {
  delivered: 'Delivered',
  partial: 'Partly delivered',
  failed: 'Not delivered',
}

function FertilizerBody({ c }: { c: FertilizerComplaint }) {
  const part = c.part
  const requestLink = `/fertilizer/requests/${encodeURIComponent(c.request.id)}`
  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-[var(--radius-lg)] border border-border bg-surface p-5">
        <h3 className="mb-3 text-[13px] font-semibold text-text-heading">Request</h3>
        <dl className="grid gap-x-8 gap-y-2.5 sm:grid-cols-2">
          <InfoRow label="Request">
            <Link to={requestLink} className="id font-medium text-primary underline-offset-2 hover:underline">
              {c.request.id}
            </Link>
          </InfoRow>
          <InfoRow label="Estate">{c.estate.name}</InfoRow>
          <InfoRow label="Status">{c.request.status}</InfoRow>
          <InfoRow label="Payment">{methodLabel(c.request.paymentMethod)}</InfoRow>
        </dl>
        <p className="mt-4 flex items-start gap-2 border-t border-border pt-3 text-xs text-text-muted">
          <Scale className="mt-px size-3.5 shrink-0" aria-hidden />
          <span>
            Resolving changes no stock, charge or payment. If one of them is wrong,{' '}
            <Link to={requestLink} className="font-medium text-primary underline-offset-2 hover:underline">
              fix it on the request
            </Link>{' '}
            first.
          </span>
        </p>
      </section>

      <section className="rounded-[var(--radius-lg)] border border-border bg-surface p-5">
        <h3 className="mb-1 text-[13px] font-semibold text-text-heading">The delivery this is about</h3>
        <p className="mb-3 text-xs text-text-muted">The last delivered part of the request.</p>
        {part ? (
          <dl className="grid gap-x-8 gap-y-2.5 sm:grid-cols-2">
            <InfoRow label="Delivered">
              {part.deliveredKg !== null ? formatWeight(part.deliveredKg) : '—'}
              {part.recordedAt ? ` · ${formatDateTime(part.recordedAt)}` : ''}
            </InfoRow>
            <InfoRow label="Agent">{part.agentName ?? '—'}</InfoRow>
            <InfoRow label="Handed over by">
              {part.handoverBy ?? '—'}
              {part.handoverAt ? ` · ${formatDateTime(part.handoverAt)}` : ''}
            </InfoRow>
            <InfoRow label="Handed over">{part.handoverKg !== null ? formatWeight(part.handoverKg) : '—'}</InfoRow>
            <InfoRow label="Owner confirmed">
              {part.ownerName ? `${part.ownerName}${part.ownerConfirmedAt ? ` · ${formatDateTime(part.ownerConfirmedAt)}` : ''}` : 'Not confirmed'}
            </InfoRow>
          </dl>
        ) : (
          <p className="text-sm text-text-muted">No delivered part is recorded.</p>
        )}

        {c.parts.length > 1 && (
          <div className="mt-4 border-t border-border pt-3">
            <h4 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-text-muted">
              <Package className="size-3.5" aria-hidden /> Every part
            </h4>
            <ul className="flex flex-col gap-1.5 text-sm">
              {c.parts.map((p) => (
                <li key={p.attemptNo} className="flex flex-wrap justify-between gap-x-4">
                  <span className="text-text">
                    Attempt {p.attemptNo} · {formatDate(p.scheduledDate)}
                  </span>
                  <span className="tabular text-text-muted">
                    {p.outcome ? OUTCOME_LABEL[p.outcome] : 'Not recorded'}
                    {p.deliveredKg !== null ? ` · ${formatWeight(p.deliveredKg)}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </div>
  )
}

function Figure({ label, value, note, tone = 'default' }: { label: string; value: string; note: string; tone?: 'default' | 'danger' }) {
  return (
    <div className="rounded-[var(--radius-md)] border border-border p-3.5">
      <dt className="text-xs font-medium uppercase tracking-wide text-text-muted">{label}</dt>
      <dd className={cn('tabular mt-1 text-xl font-semibold', tone === 'danger' ? 'text-danger-fg' : 'text-text-heading')}>{value}</dd>
      <dd className="mt-0.5 text-xs text-text-muted">{note}</dd>
    </div>
  )
}

function InfoRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 text-sm">
      <dt className="text-text-muted">{label}</dt>
      <dd className="text-right text-text">{children}</dd>
    </div>
  )
}
