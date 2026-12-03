import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Loader2, Pencil, ShieldOff, UserCheck, X } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { DataTable, RowAction, type Column } from '@/components/data/DataTable'
import { EmptyState } from '@/components/data/EmptyState'
import { ErrorState } from '@/components/data/ErrorState'
import { LightConfirmModal } from '@/components/patterns/LightConfirmModal'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { Tabs } from '@/components/ui/Tabs'
import { useToast } from '@/components/ui/Toast'
import { useAuth } from '@/context/AuthContext'
import { formatDateTime } from '@/lib/format'
import * as registrations from '@/services/ownerRegistrations'
import type { OwnerRegistration, RegistrationView } from './registration-types'

/*
  Estate owners who signed up in the app wait here until an Officer checks them (Users-Roles-
  Addendum §12): they can't sign in, register estates or log requests before that. Verify,
  Reject (reason), Correct details (reason) — Estate Owners: Edit. Release phone & NIC of a
  rejected sign-up (an impersonation), so the real person can register — Approve. Every action is
  audited with before / after.
*/

const TABS: { id: RegistrationView; label: string }[] = [
  { id: 'pending', label: 'Waiting' },
  { id: 'rejected', label: 'Rejected' },
  { id: 'verified', label: 'Verified (30 days)' },
]

type Dialog =
  | { kind: 'verify' | 'reject' | 'correct' | 'release'; row: OwnerRegistration }
  | null

const when = (at: string | null, by: string | null) => (at ? `${formatDateTime(at)}${by ? ` · ${by}` : ''}` : '—')

function ReasonField({ value, onChange, label = 'Reason' }: { value: string; onChange: (v: string) => void; label?: string }) {
  return (
    <div className="mt-3 flex flex-col gap-1.5">
      <label htmlFor="registration-reason" className="text-xs font-medium uppercase tracking-wide text-text-muted">
        {label} (required)
      </label>
      <textarea
        id="registration-reason"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={500}
        rows={3}
        className="w-full rounded-[var(--radius-md)] border border-border bg-surface px-3 py-2 text-sm text-text focus:border-primary focus:outline-none"
      />
    </div>
  )
}

export function OwnerRegistrationsPage() {
  const { can } = useAuth()
  const canDecide = can('estateOwners', 'edit')
  const canRelease = can('estateOwners', 'approve')
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const [params, setParams] = useSearchParams()
  const view = (TABS.find((t) => t.id === params.get('tab'))?.id ?? 'pending') as RegistrationView
  const [dialog, setDialog] = useState<Dialog>(null)
  const [reason, setReason] = useState('')
  const [draft, setDraft] = useState({ name: '', phone: '', nic: '' })

  const { data, isPending, isError, refetch } = useQuery({
    queryKey: ['estate-registrations', view],
    queryFn: () => registrations.list(view),
    enabled: canDecide,
  })

  const open = (kind: NonNullable<Dialog>['kind'], row: OwnerRegistration) => {
    setReason('')
    setDraft({ name: row.name, phone: row.phone ?? '', nic: row.nic ?? '' })
    setDialog({ kind, row })
  }
  const close = () => setDialog(null)

  const act = useMutation({
    mutationFn: async (d: NonNullable<Dialog>) => {
      const { row } = d
      if (d.kind === 'verify') return registrations.verify(row.id)
      if (d.kind === 'reject') return registrations.reject(row.id, reason.trim())
      if (d.kind === 'release') return registrations.release(row.id, reason.trim())
      const changes: { name?: string; phone?: string; nic?: string } = {}
      if (draft.name.trim() !== row.name) changes.name = draft.name.trim()
      if (draft.phone.trim() !== (row.phone ?? '')) changes.phone = draft.phone.trim()
      if (draft.nic.trim().toUpperCase() !== (row.nic ?? '')) changes.nic = draft.nic.trim().toUpperCase()
      return registrations.correct(row.id, { ...changes, reason: reason.trim() })
    },
    onSuccess: (r, d) => {
      const done = { verify: 'verified — they can sign in now', reject: 'rejected', correct: 'details corrected', release: 'phone and NIC released' }
      toast(`${r.name}: ${done[d.kind]}`, d.kind === 'verify' || d.kind === 'correct' ? 'success' : 'warning')
      void queryClient.invalidateQueries({ queryKey: ['estate-registrations'] })
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      close()
    },
    onError: (err) => toast(err instanceof Error ? err.message : 'That did not work', 'danger'),
  })

  const released = (r: OwnerRegistration) => r.releasedAt !== null
  const columns: Column<OwnerRegistration>[] = [
    { key: 'name', header: 'Name', render: (r) => <span className="font-medium text-text">{r.name}</span> },
    {
      key: 'phone',
      header: 'Phone',
      render: (r) => (released(r) ? <span className="text-text-muted">Released</span> : <span className="tabular-nums">{r.phone}</span>),
    },
    { key: 'nic', header: 'NIC', render: (r) => <span className="tabular-nums">{r.nic ?? '—'}</span> },
    ...(view === 'pending'
      ? [{ key: 'registeredAt', header: 'Signed up', render: (r: OwnerRegistration) => when(r.registeredAt, null) }]
      : view === 'rejected'
        ? [
            { key: 'rejectedAt', header: 'Rejected', render: (r: OwnerRegistration) => when(r.rejectedAt, r.rejectedBy) },
            {
              key: 'reason',
              header: 'Reason',
              render: (r: OwnerRegistration) => (
                <span className="text-text-muted">
                  {r.rejectionReason ?? '—'}
                  {released(r) && <span className="block text-xs">Released {when(r.releasedAt, r.releasedBy)}</span>}
                </span>
              ),
            },
          ]
        : [{ key: 'verifiedAt', header: 'Verified', render: (r: OwnerRegistration) => when(r.verifiedAt, r.verifiedBy) }]),
  ]

  const rowActions = (r: OwnerRegistration) =>
    view === 'verified' || released(r) ? null : (
      <>
        <RowAction icon={<Check className="size-4" />} label="Verify" onClick={() => open('verify', r)} />
        <RowAction icon={<Pencil className="size-4" />} label="Correct details" onClick={() => open('correct', r)} />
        {view === 'pending' && <RowAction icon={<X className="size-4" />} label="Reject" tone="danger" onClick={() => open('reject', r)} />}
        {view === 'rejected' && canRelease && (
          <RowAction icon={<ShieldOff className="size-4" />} label="Release phone & NIC" tone="danger" onClick={() => open('release', r)} />
        )}
      </>
    )

  const reasonOk = reason.trim().length >= 3
  const changed =
    dialog?.kind === 'correct' &&
    (draft.name.trim() !== dialog.row.name ||
      draft.phone.trim() !== (dialog.row.phone ?? '') ||
      draft.nic.trim().toUpperCase() !== (dialog.row.nic ?? ''))

  return (
    <div>
      <PageHeader
        title="Owner registrations"
        breadcrumb={[{ label: 'Home', to: '/dashboard' }, { label: 'Estate Owners', to: '/estates' }, { label: 'Registrations' }]}
        description="Estate owners who signed up in the app. They can't sign in until someone here checks them — compare the name and NIC with their ID."
      />

      {!canDecide ? (
        <EmptyState
          icon={<UserCheck className="size-6" strokeWidth={1.5} />}
          title="Verifying registrations needs Edit on Estate Owners"
          description="Ask an Administrator if you should be checking new estate owners."
        />
      ) : (
        <>
          <Tabs
            tabs={TABS}
            active={view}
            onChange={(id) => setParams(id === 'pending' ? {} : { tab: id }, { replace: true })}
            className="mb-4"
          />
          {isPending ? (
            <div className="flex items-center justify-center py-16">
              <Loader2 className="size-6 animate-spin text-text-muted" aria-hidden />
            </div>
          ) : isError || !data ? (
            <ErrorState title="Couldn't load registrations" onRetry={() => void refetch()} />
          ) : (
            <DataTable
              columns={columns}
              rows={data}
              rowKey={(r) => String(r.id)}
              actions={rowActions}
              emptyState={
                <EmptyState
                  icon={<UserCheck className="size-6" strokeWidth={1.5} />}
                  title={view === 'pending' ? 'Nobody is waiting' : view === 'rejected' ? 'No rejected registrations' : 'None verified in the last 30 days'}
                  description={view === 'pending' ? 'New sign-ups from the app appear here.' : undefined}
                />
              }
            />
          )}
        </>
      )}

      <LightConfirmModal
        open={dialog?.kind === 'verify'}
        onClose={close}
        onConfirm={() => dialog && act.mutate(dialog)}
        loading={act.isPending}
        title={`Verify ${dialog?.row.name ?? ''}?`}
        message="They can sign in, register their estates, log collection requests and add managers. Check the name and NIC against their ID first."
        confirmLabel="Verify"
      />

      <LightConfirmModal
        open={dialog?.kind === 'reject'}
        onClose={close}
        onConfirm={() => dialog && act.mutate(dialog)}
        loading={act.isPending}
        confirmDisabled={!reasonOk}
        tone="danger"
        title={`Reject ${dialog?.row.name ?? ''}?`}
        message="They won't be able to sign in; the app tells them to contact the factory. The sign-up is kept, so it can still be verified later."
        confirmLabel="Reject"
      >
        <ReasonField value={reason} onChange={setReason} />
      </LightConfirmModal>

      <LightConfirmModal
        open={dialog?.kind === 'release'}
        onClose={close}
        onConfirm={() => dialog && act.mutate(dialog)}
        loading={act.isPending}
        confirmDisabled={!reasonOk}
        tone="danger"
        title="Release this phone number and NIC?"
        message={`For a sign-up made in someone else's name: ${dialog?.row.phone ?? ''} and NIC ${dialog?.row.nic ?? ''} are freed so the real person can register them. This rejected sign-up is kept for the record, without them. It can't be undone.`}
        confirmLabel="Release"
      >
        <ReasonField value={reason} onChange={setReason} />
      </LightConfirmModal>

      <Modal
        open={dialog?.kind === 'correct'}
        onClose={close}
        title={`Correct details — ${dialog?.row.name ?? ''}`}
        footer={
          <>
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button onClick={() => dialog && act.mutate(dialog)} loading={act.isPending} disabled={!changed || !reasonOk}>
              Save corrections
            </Button>
          </>
        }
      >
        <p className="mb-3 text-sm text-text-muted">For a typing mistake made at sign-up. This doesn&rsquo;t verify them.</p>
        <div className="flex flex-col gap-3">
          <Input label="Name" value={draft.name} maxLength={32} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          <Input label="Phone" value={draft.phone} inputMode="tel" onChange={(e) => setDraft({ ...draft, phone: e.target.value })} />
          <Input label="NIC" value={draft.nic} onChange={(e) => setDraft({ ...draft, nic: e.target.value })} />
        </div>
        <ReasonField value={reason} onChange={setReason} label="Why" />
      </Modal>
    </div>
  )
}
