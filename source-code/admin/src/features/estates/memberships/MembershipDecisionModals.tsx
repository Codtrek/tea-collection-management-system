import { useId, useState } from 'react'
import { LightConfirmModal } from '@/components/patterns/LightConfirmModal'
import { Input } from '@/components/ui/Input'
import { Select } from '@/components/ui/Select'
import { formatDate } from '@/lib/format'
import { PAYOUT_LABEL, reapplyDateFrom } from './membership-filters'
import type { ApprovalOptions, ApproveInput, MembershipRequestRow, PayoutMethod } from './types'

/*
  The three decisions on an estate's request. Each confirms in a LightConfirmModal (they are
  reversible by a later decision, not money movements); the server re-checks everything and its
  message is shown as a toast when it refuses (number in use, already decided, another factory's
  estate).
*/

const REASON_MAX = 500

function ReasonField({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  const id = useId()
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs font-medium uppercase tracking-wide text-text-muted">
        Reason (required)
      </label>
      <textarea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={REASON_MAX}
        rows={3}
        aria-required
        autoFocus
        placeholder={placeholder}
        className="w-full rounded-[var(--radius-md)] border border-border bg-surface px-3 py-2 text-sm text-text focus:border-primary focus:outline-none"
      />
      <p className="text-right text-xs tabular-nums text-text-muted">
        {value.length}/{REASON_MAX}
      </p>
    </div>
  )
}

export function ApproveMembershipModal({
  request,
  options,
  loading,
  onClose,
  onConfirm,
}: {
  request: MembershipRequestRow
  options: ApprovalOptions | undefined
  loading: boolean
  onClose: () => void
  onConfirm: (input: ApproveInput) => void
}) {
  // the next free number arrives with the options; the approver may type another
  const [supplierNo, setSupplierNo] = useState<string | null>(null)
  const [routeId, setRouteId] = useState('')
  const [payout, setPayout] = useState<PayoutMethod>(request.hasBankDetails ? 'bank' : 'cash')
  const routes = options?.routes ?? []
  const route = routeId || (routes.length === 1 ? String(routes[0].id) : '')
  const number = (supplierNo ?? options?.nextSupplierNo ?? '').trim().toUpperCase()
  const numberOk = /^[A-Z0-9][A-Z0-9-]{0,19}$/.test(number)
  const ready = Boolean(options) && route !== '' && numberOk

  return (
    <LightConfirmModal
      open
      onClose={onClose}
      onConfirm={() => onConfirm({ routeId: Number(route), supplierNo: number, payoutMethod: payout })}
      loading={loading}
      confirmDisabled={!ready}
      title={`Approve ${request.estateName}`}
      confirmLabel="Approve supplier"
      message={
        <>
          {request.estateName} ({request.estateId}) becomes a supplier of this factory: it goes on the route you pick and
          can request collection. The owner is told.
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Select
          label="Route"
          placeholder={options ? 'Choose one of your routes' : 'Loading routes…'}
          value={route}
          onChange={(e) => setRouteId(e.target.value)}
          options={routes.map((r) => ({ value: String(r.id), label: r.name }))}
          disabled={!options}
        />
        <Input
          label="Supplier number"
          value={supplierNo ?? options?.nextSupplierNo ?? ''}
          onChange={(e) => setSupplierNo(e.target.value)}
          maxLength={20}
          hint="The next free number is filled in. Letters, digits or dashes; never reused in this factory."
          error={number && !numberOk ? 'Letters, digits or dashes, up to 20.' : undefined}
        />
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1.5 text-xs font-medium uppercase tracking-wide text-text-muted">Payout method</legend>
          <div className="flex flex-wrap gap-4">
            {(['bank', 'cash'] as const).map((m) => (
              <label key={m} className="inline-flex cursor-pointer items-center gap-2 text-sm text-text">
                <input
                  type="radio"
                  name="payout"
                  value={m}
                  checked={payout === m}
                  onChange={() => setPayout(m)}
                  className="accent-[var(--color-primary)]"
                />
                {PAYOUT_LABEL[m]}
              </label>
            ))}
          </div>
          {payout === 'bank' && !request.hasBankDetails && (
            <p className="text-xs text-warning-fg">
              No bank details on file. Settlements for this estate are held until they're added.
            </p>
          )}
        </fieldset>
      </div>
    </LightConfirmModal>
  )
}

export function RejectMembershipModal({
  request,
  waitDays,
  loading,
  onClose,
  onConfirm,
}: {
  request: MembershipRequestRow
  /** from the approval options; unknown while they load */
  waitDays: number | undefined
  loading: boolean
  onClose: () => void
  onConfirm: (reason: string) => void
}) {
  const [reason, setReason] = useState('')
  // the date is shown, not decided here: the server sets it from the same setting
  const [now] = useState(() => new Date())
  return (
    <LightConfirmModal
      open
      onClose={onClose}
      onConfirm={() => onConfirm(reason.trim())}
      loading={loading}
      confirmDisabled={!reason.trim()}
      tone="danger"
      title={`Reject ${request.estateName}`}
      confirmLabel="Reject request"
      message={
        <>
          The owner sees your reason.{' '}
          {waitDays !== undefined ? (
            <>
              They can ask again on <strong className="text-text">{formatDate(reapplyDateFrom(now, waitDays))}</strong> (
              {waitDays} days), unless you allow it earlier.
            </>
          ) : (
            <>They can ask again after the waiting period, unless you allow it earlier.</>
          )}
        </>
      }
    >
      <ReasonField value={reason} onChange={setReason} placeholder="Why can't the factory take this estate now?" />
    </LightConfirmModal>
  )
}

export function AllowEarlyModal({
  request,
  loading,
  onClose,
  onConfirm,
}: {
  request: MembershipRequestRow
  loading: boolean
  onClose: () => void
  onConfirm: (reason: string) => void
}) {
  const [reason, setReason] = useState('')
  return (
    <LightConfirmModal
      open
      onClose={onClose}
      onConfirm={() => onConfirm(reason.trim())}
      loading={loading}
      confirmDisabled={!reason.trim()}
      title="Allow an early re-request"
      confirmLabel="Allow now"
      message={
        <>
          {request.estateName} was turned down
          {request.reapplyAfter ? <> and could ask again on {formatDate(request.reapplyAfter)}</> : null}. Allowing it lets
          the owner ask again now. The owner is told.
        </>
      }
    >
      <ReasonField value={reason} onChange={setReason} placeholder="What changed?" />
    </LightConfirmModal>
  )
}
