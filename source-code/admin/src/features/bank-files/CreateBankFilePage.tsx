import { useState } from 'react'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Landmark, Loader2, LockKeyhole } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { DataTable, type Column } from '@/components/data/DataTable'
import { EmptyState } from '@/components/data/EmptyState'
import { ErrorState } from '@/components/data/ErrorState'
import { LightConfirmModal } from '@/components/patterns/LightConfirmModal'
import { MonthPicker } from '@/components/patterns/MonthPicker'
import { Button, buttonClasses } from '@/components/ui/Button'
import { Select } from '@/components/ui/Select'
import { useToast } from '@/components/ui/Toast'
import { useAuth } from '@/context/AuthContext'
import { formatCurrency, formatDate } from '@/lib/format'
import { currentMonth, monthOptionsFor } from '@/lib/month'
import { createBankFile, previewBankFile, putBack, undoAdd } from '@/services/bank-files'
import { AddByHandModal } from './AddByHandModal'
import { PAYEE_LABEL, paymentCount, readScope } from './bank-file-view'
import { LeaveOutModal } from './LeaveOutModal'
import { PaysNobodyNotice } from './PaysNobodyNotice'
import type { PayeeType, PreviewLeftOut, PreviewPayment } from './types'

const paymentColumns: Column<PreviewPayment>[] = [
  { key: 'payee', header: 'Payee', minWidth: 170, sortable: true, sortValue: (p) => p.payeeName, render: (p) => <PaidPayee payment={p} /> },
  { key: 'bank', header: 'Bank', minWidth: 160, render: (p) => <Payee name={p.bank} description={p.branch} /> },
  { key: 'account', header: 'Account', minWidth: 100, render: (p) => <span className="tabular-nums">{p.accountMasked}</span> },
  { key: 'amount', header: 'Amount', align: 'right', minWidth: 120, sortable: true, sortValue: (p) => p.amount, render: (p) => <span className="font-medium">{formatCurrency(p.amount)}</span> },
]

const leftOutColumns: Column<PreviewLeftOut>[] = [
  { key: 'payee', header: 'Payee', minWidth: 170, render: (p) => <Payee name={p.payeeName} description={p.description} id={p.id} /> },
  { key: 'amount', header: 'Amount', align: 'right', minWidth: 120, render: (p) => (p.amount === null ? <span className="text-text-muted">Not final</span> : formatCurrency(p.amount)) },
  {
    key: 'reason',
    header: 'Why it is left out',
    minWidth: 220,
    render: (p) => (
      <div>
        <p>{p.reason}</p>
        {p.byHand && (
          <p className="text-xs text-text-muted">
            Left out by {p.byHand.by} on {formatDate(p.byHand.at)}
          </p>
        )}
        {p.addByHand?.why && <p className="text-xs text-text-muted">Can’t be added by hand: {p.addByHand.why}</p>}
      </div>
    ),
  },
]

function Payee({ name, description, id }: { name: string; description: string; id?: string }) {
  return (
    <div>
      <p className="font-medium text-text">{name}</p>
      <p className="text-xs text-text-muted">
        {description}
        {id && (
          <>
            {' '}
            · <span className="id">{id}</span>
          </>
        )}
      </p>
    </div>
  )
}

function PaidPayee({ payment: p }: { payment: PreviewPayment }) {
  return (
    <div>
      <Payee name={p.payeeName} description={p.description} id={p.id} />
      {p.added && (
        <p className="mt-1 text-xs text-text-muted">
          Added by hand by {p.added.by} on {formatDate(p.added.at)}: {p.added.reason}
        </p>
      )}
    </div>
  )
}

/*
  Make a bank payment file for one payee type and month (Bank-File-Addendum): what goes in, what is
  left out and why, then create. The type and month live in the URL, so Payment Settlements and
  Payroll can open it filled in. The server checks everything again when the file is created.
*/
export function CreateBankFilePage() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { toast } = useToast()
  const [params, setParams] = useSearchParams()
  const { can } = useAuth()
  const canAdd = can('bankFiles', 'approve')
  const thisMonth = currentMonth()
  const { type, month } = readScope(params, thisMonth)
  const setScope = (next: { type?: PayeeType; month?: string }) => setParams({ type, month, ...next }, { replace: true })
  const [leaving, setLeaving] = useState<PreviewPayment | null>(null)
  const [adding, setAdding] = useState<PreviewLeftOut | null>(null)
  const [confirming, setConfirming] = useState(false)

  const preview = useQuery({
    queryKey: ['bank-files', 'preview', type, month],
    queryFn: () => previewBankFile(type, month),
    placeholderData: keepPreviousData,
    // money: always what the server says now, never an old list
    staleTime: 0,
  })
  const refresh = () => void qc.invalidateQueries({ queryKey: ['bank-files'] })

  const back = useMutation({
    mutationFn: (p: PreviewLeftOut) => putBack(p.byHand!.id),
    onSuccess: (_, p) => {
      toast(`${p.payeeName} can go into a file again`)
      refresh()
    },
    onError: (err) => {
      toast(err.message, 'danger')
      refresh()
    },
  })
  const undo = useMutation({
    mutationFn: (p: PreviewPayment) => undoAdd(p.added!.id),
    onSuccess: (_, p) => {
      toast(`${p.payeeName} is left out again`)
      refresh()
    },
    onError: (err) => {
      toast(err.message, 'danger')
      refresh()
    },
  })
  const create = useMutation({
    mutationFn: (seen: { count: number; total: number }) =>
      createBankFile({ type, month, expectedCount: seen.count, expectedTotal: seen.total }),
    onSuccess: (file) => {
      toast(`${file.number} created. Nobody has been paid yet.`)
      // leave first: this page would otherwise flash an empty list, its payments now being in the file
      navigate(`/bank-files/${file.id}`)
      void qc.invalidateQueries({ queryKey: ['bank-files'], refetchType: 'none' })
    },
    onError: () => {
      setConfirming(false)
      refresh()
    },
  })

  const data = preview.data
  // while another month loads, the old list must not be created under the new month
  const showing = data && data.type === type && data.month === month ? data : null
  const ready = showing !== null && !showing.blocked && showing.count > 0

  return (
    <div>
      <PageHeader
        title="New Bank Payment File"
        breadcrumb={[{ label: 'Home', to: '/dashboard' }, { label: 'Bank Payment Files', to: '/bank-files' }, { label: 'New' }]}
        description="Final payments made by bank transfer. Drafts, cash payments and payments with missing bank details are left out."
      />
      <PaysNobodyNotice />

      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Select
          aria-label="Who is paid"
          value={type}
          onChange={(e) => setScope({ type: e.target.value as PayeeType })}
          options={Object.entries(PAYEE_LABEL).map(([value, label]) => ({ value, label }))}
        />
        <MonthPicker month={month} options={monthOptionsFor(thisMonth, [month])} onChange={(m) => setScope({ month: m })} ariaLabel="Month to pay" />
        {preview.isFetching && <Loader2 className="size-4 animate-spin text-text-muted" aria-label="Updating" />}
      </div>

      {create.isError && (
        <p role="alert" className="mb-4 rounded-[var(--radius-md)] bg-danger-bg px-4 py-3 text-sm text-danger-fg">
          {create.error.message}
        </p>
      )}

      {preview.isError ? (
        <ErrorState title="Couldn't load the payments" description={preview.error.message} onRetry={() => void preview.refetch()} />
      ) : !showing ? (
        <div className="flex items-center justify-center py-24" role="status" aria-label="Loading the payments">
          <Loader2 className="size-6 animate-spin text-text-muted" aria-hidden />
        </div>
      ) : showing.blocked ? (
        <EmptyState
          icon={<LockKeyhole className="size-6" strokeWidth={1.5} />}
          title={showing.startMonth ? `No file can be made for ${showing.period}` : 'The start month isn’t set yet'}
          description={showing.blocked}
          action={
            <Link to="/bank-files" className={buttonClasses({ size: 'sm', variant: showing.startMonth ? 'secondary' : 'primary' })}>
              {showing.startMonth ? 'See the start month' : 'Set the start month'}
            </Link>
          }
        />
      ) : (
        <>
          <section
            aria-label="In this file"
            className="mb-4 flex flex-wrap items-center justify-between gap-4 rounded-[var(--radius-lg)] bg-surface px-5 py-4 shadow-[var(--shadow-1)]"
          >
            <div>
              <p className="text-[13px] text-text-muted">
                {PAYEE_LABEL[type]}, {showing.period} · {paymentCount(showing.count)}
              </p>
              <p className="tabular text-2xl font-semibold text-text-heading" data-testid="file-total">
                {formatCurrency(showing.total)}
              </p>
            </div>
            <Button onClick={() => setConfirming(true)} disabled={!ready || preview.isFetching}>
              <Landmark className="size-4" /> Create bank file
            </Button>
          </section>

          <h2 className="mb-2 text-base font-semibold text-text-heading">Goes in the file ({showing.count})</h2>
          <DataTable
            columns={paymentColumns}
            rows={showing.payments}
            rowKey={(p) => p.id}
            valign="top"
            emptyState={<EmptyState title={`Nothing to pay by bank for ${showing.period}`} description={showing.leftOut.length > 0 ? 'Every payment is left out. The reasons are below.' : 'No settlements or payroll for this month yet.'} />}
            actions={(p) =>
              !p.added ? (
                <Button size="sm" variant="secondary" aria-label={`Leave out ${p.payeeName}`} onClick={() => setLeaving(p)}>
                  Leave out
                </Button>
              ) : canAdd ? (
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label={`Undo adding ${p.payeeName}`}
                  loading={undo.isPending && undo.variables?.id === p.id}
                  onClick={() => undo.mutate(p)}
                >
                  Undo
                </Button>
              ) : null
            }
          />

          {showing.leftOut.length > 0 && (
            <>
              <h2 className="mb-2 mt-8 text-base font-semibold text-text-heading">Left out ({showing.leftOut.length})</h2>
              <DataTable
                columns={leftOutColumns}
                rows={showing.leftOut}
                rowKey={(p) => p.id}
                valign="top"
                actions={(p) =>
                  p.byHand ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      aria-label={`Put back ${p.payeeName}`}
                      loading={back.isPending && back.variables?.id === p.id}
                      onClick={() => back.mutate(p)}
                    >
                      Put back
                    </Button>
                  ) : p.addByHand?.allowed && canAdd ? (
                    <Button size="sm" variant="secondary" aria-label={`Add ${p.payeeName} by hand`} onClick={() => setAdding(p)}>
                      Add by hand
                    </Button>
                  ) : null
                }
              />
            </>
          )}
        </>
      )}

      {adding && <AddByHandModal type={type} payment={adding} onClose={() => setAdding(null)} />}
      {leaving && <LeaveOutModal type={type} payment={leaving} onClose={() => setLeaving(null)} />}
      {showing && (
        <LightConfirmModal
          open={confirming}
          onClose={() => setConfirming(false)}
          onConfirm={() => create.mutate(showing)}
          title="Create this bank file?"
          message={
            <>
              {PAYEE_LABEL[type]}, {showing.period}: {paymentCount(showing.count)}, {formatCurrency(showing.total)}. These payments
              can’t go into another file unless this one is cancelled, and that takes two people. Nobody is paid until your bank
              processes the file.
            </>
          }
          confirmLabel="Create file"
          loading={create.isPending}
        />
      )}
    </div>
  )
}
