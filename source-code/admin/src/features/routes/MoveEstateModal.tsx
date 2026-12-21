import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, ArrowRight, Loader2 } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { Textarea } from '@/components/ui/Textarea'
import { ApiError } from '@/lib/api'
import { formatDate, formatWeight } from '@/lib/format'
import { getMovePreview } from '@/services/routes'
import { moveConfirmState, type PreviewState } from './move-confirm'
import type { MapEstate, MovePreview } from './types'

const STATUS: Record<string, string> = {
  submitted: 'Requested',
  approved: 'Approved',
  agent_assigned: 'Agent assigned',
}

/** What follows the estate to this route (the body of the confirmation; no data fetching). */
export function MoveEstateSummary({ preview, routeName }: { preview: MovePreview; routeName: string }) {
  return (
    <div className="flex flex-col gap-4 text-sm">
      {preview.estates.map((e) => (
        <div key={e.estateId} className="flex flex-col gap-3">
          <p>
            <span className="font-medium text-text-heading">{e.name}</span> ({e.estateNo}) is on{' '}
            <span className="font-medium text-text-heading">{e.fromRoute.name}</span> now. Moving it takes it off{' '}
            {e.fromRoute.name} and puts it on {routeName}.
          </p>
          {e.blocked && (
            <p role="alert" className="flex gap-2 rounded-[var(--radius-md)] bg-danger-bg px-3 py-2 text-danger-fg">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>{e.blocked}</span>
            </p>
          )}
          <section>
            <h3 className="text-xs font-medium uppercase tracking-wide text-text-muted">Uncollected tea collections that move</h3>
            {e.records.length === 0 ? (
              <p className="mt-1 text-text-muted">None.</p>
            ) : (
              <ul className="mt-1 flex flex-col gap-0.5">
                {e.records.map((r) => (
                  <li key={r.recordId} className="tabular-nums">
                    {r.recordId} · {formatDate(r.date)} · {STATUS[r.status] ?? r.status}
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section>
            <h3 className="text-xs font-medium uppercase tracking-wide text-text-muted">Fertilizer deliveries that move</h3>
            {e.deliveries.length === 0 ? (
              <p className="mt-1 text-text-muted">None.</p>
            ) : (
              <ul className="mt-1 flex flex-col gap-0.5">
                {e.deliveries.map((d) => (
                  <li key={d.deliveryId} className="tabular-nums">
                    {d.requestId} · {d.item} {formatWeight(d.qtyKg)} · {formatDate(d.scheduledDate)}
                    {d.newDate !== d.scheduledDate && (
                      <>
                        {' '}
                        <ArrowRight className="inline size-3.5" aria-label="moves to" /> {formatDate(d.newDate)}
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {e.fertilizerRequests.length > 0 && (
              <p className="mt-1 text-text-muted">
                {e.fertilizerRequests.length} fertilizer request{e.fertilizerRequests.length === 1 ? '' : 's'} not yet sent out
                ({e.fertilizerRequests.map((q) => `${q.requestId} ${q.item}`).join(', ')}) will be delivered on {routeName}.
              </p>
            )}
          </section>
        </div>
      ))}
      <p className="rounded-[var(--radius-md)] bg-surface-sunken px-3 py-2">
        The owner’s next collection day becomes{' '}
        <span className="font-medium text-text-heading">
          {preview.ownerNextCollectionDay ? formatDate(preview.ownerNextCollectionDay) : 'not set: this route has no collection days yet'}
        </span>
        .
        {preview.effectiveDate && (
          <span className="block text-xs text-text-muted">The move counts from {formatDate(preview.effectiveDate)}.</span>
        )}
      </p>
    </div>
  )
}

export interface MoveEstateModalProps {
  routeId: number
  routeName: string
  estate: MapEstate
  onClose: () => void
  onConfirm: (reason: string) => void
}

/*
  "Currently on Route X. Move it here?" (Routes-Addendum §4). Shows what follows the estate (from
  GET /routes/:id/move-preview, the same rule the move itself uses), needs a reason, and can't be
  confirmed while the server says the move would be refused. The move is saved on Review.
*/
export function MoveEstateModal({ routeId, routeName, estate, onClose, onConfirm }: MoveEstateModalProps) {
  const [reason, setReason] = useState('')
  const q = useQuery({
    queryKey: ['routes', routeId, 'move-preview', estate.estateId],
    queryFn: () => getMovePreview(routeId, [estate.estateId]),
    staleTime: 0,
  })
  const state: PreviewState = q.isPending
    ? { kind: 'loading' }
    : q.isError
      ? { kind: 'error', message: q.error instanceof ApiError ? q.error.message : 'Couldn’t check what moves with the estate.' }
      : { kind: 'ready', preview: q.data }
  const confirm = moveConfirmState(state, reason)

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={`Currently on ${estate.routeName ?? 'another route'}. Move it here?`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => onConfirm(reason.trim())} disabled={confirm.disabled} title={confirm.why ?? undefined}>
            Move to {routeName}
          </Button>
        </>
      }
    >
      {state.kind === 'loading' && (
        <div className="flex items-center gap-2 py-6 text-sm text-text-muted" role="status">
          <Loader2 className="size-4 animate-spin" aria-hidden /> Checking what moves with {estate.name}…
        </div>
      )}
      {state.kind === 'error' && (
        <p role="alert" className="rounded-[var(--radius-md)] bg-danger-bg px-3 py-2 text-sm text-danger-fg">
          {state.message}
        </p>
      )}
      {state.kind === 'ready' && <MoveEstateSummary preview={state.preview} routeName={routeName} />}
      {state.kind === 'ready' && !state.preview.estates.some((e) => e.blocked) && (
        <div className="mt-4">
          <Textarea
            label="Reason for the move"
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={500}
            placeholder="e.g. Closer to this route’s other stops"
          />
        </div>
      )}
    </Modal>
  )
}
