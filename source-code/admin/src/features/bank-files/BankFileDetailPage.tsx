import { useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useParams } from 'react-router-dom'
import { Ban, FileSpreadsheet, FileText, Loader2 } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { DataTable, type Column } from '@/components/data/DataTable'
import { ErrorState } from '@/components/data/ErrorState'
import { LightConfirmModal } from '@/components/patterns/LightConfirmModal'
import { Button } from '@/components/ui/Button'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { Textarea } from '@/components/ui/Textarea'
import { useToast } from '@/components/ui/Toast'
import { useAuth } from '@/context/AuthContext'
import { saveBlob } from '@/lib/csv'
import { formatCurrency, formatDateTime } from '@/lib/format'
import { confirmCancel, downloadBankFile, getBankFile, refuseCancel, requestCancel } from '@/services/bank-files'
import { downloadName, PAYEE_LABEL, STATUS } from './bank-file-view'
import { PaysNobodyNotice } from './PaysNobodyNotice'
import type { BankFileDetail, BankFileFormat, BankFileLine } from './types'

type Step = 'request' | 'confirm' | 'refuse'

const lineColumns: Column<BankFileLine>[] = [
  { key: 'position', header: 'No.', render: (l) => <span className="tabular-nums">{l.position}</span> },
  { key: 'payee', header: 'Payee', minWidth: 170, render: (l) => <TwoLines top={l.payeeName} bottom={l.description} /> },
  { key: 'bank', header: 'Bank', minWidth: 160, render: (l) => <TwoLines top={l.bank} bottom={l.branch} /> },
  { key: 'account', header: 'Account', minWidth: 100, render: (l) => <span className="tabular-nums">{l.accountMasked}</span> },
  { key: 'reference', header: 'Reference', minWidth: 120, render: (l) => <span className="id">{l.reference}</span> },
  { key: 'amount', header: 'Amount', align: 'right', minWidth: 120, render: (l) => <span className="font-medium">{formatCurrency(l.amount)}</span> },
]

type LeftOutRow = BankFileDetail['leftOut'][number] & { key: string }
const leftOutColumns: Column<LeftOutRow>[] = [
  { key: 'name', header: 'Payee', minWidth: 170 },
  { key: 'amount', header: 'Amount', align: 'right', minWidth: 120, render: (x) => (x.amount === null ? <span className="text-text-muted">Not final</span> : formatCurrency(x.amount)) },
  { key: 'reason', header: 'Why it was left out', minWidth: 220 },
]

function TwoLines({ top, bottom }: { top: string; bottom: string }) {
  return (
    <div>
      <p className="text-text">{top}</p>
      <p className="text-xs text-text-muted">{bottom}</p>
    </div>
  )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-text-muted">{label}</dt>
      <dd className="mt-0.5 text-sm text-text-heading">{children}</dd>
    </div>
  )
}

/** How often the file left the portal: what a person needs to know before cancelling it. */
function downloadText({ downloads: d }: BankFileDetail): string {
  if (!d.lastAt) return 'This file was never downloaded.'
  return `This file was downloaded ${d.count} time${d.count === 1 ? '' : 's'}, last by ${d.lastBy} on ${formatDateTime(d.lastAt)}. Cancelling it here doesn’t stop a transfer already sent to the bank. Check with the bank first.`
}

/** Where a cancel stands: waiting, refused or done. */
export function CancelPanel({ file, canDecide, onDecide }: { file: BankFileDetail; canDecide: boolean; onDecide: (step: Step) => void }) {
  const c = file.cancel
  if (!c) return null
  const waiting = file.status === 'cancel_requested'
  const title = waiting ? 'Waiting for a second person to confirm the cancel' : file.status === 'cancelled' ? 'This file is cancelled' : 'The last cancel was refused'
  return (
    <section aria-label="Cancel" className="mb-4 rounded-[var(--radius-lg)] border border-border bg-surface px-5 py-4">
      <h2 className="text-base font-semibold text-text-heading">{title}</h2>
      <p className="mt-1 text-sm text-text">
        {c.requestedBy} asked to cancel it on {formatDateTime(c.requestedAt)}. Reason: {c.reason}
      </p>
      {c.decidedAt && (
        <p className="mt-1 text-sm text-text">
          {c.decidedBy} {file.status === 'cancelled' ? 'confirmed' : 'refused'} on {formatDateTime(c.decidedAt)}.
          {c.refusalNote && ` Reason: ${c.refusalNote}`}
        </p>
      )}
      {file.status === 'cancelled' && <p className="mt-1 text-sm text-text-muted">Its payments can go into a new file.</p>}
      {waiting && (
        <>
          <p className="mt-2 text-sm text-text-muted">
            {downloadText(file)} It can’t be downloaded while this waits, and its payments stay locked in it.
          </p>
          {canDecide && !c.requestedByMe ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" variant="danger" onClick={() => onDecide('confirm')}>
                Confirm the cancel
              </Button>
              <Button size="sm" variant="secondary" onClick={() => onDecide('refuse')}>
                Refuse
              </Button>
            </div>
          ) : (
            <p className="mt-2 text-sm font-medium text-text">
              {file.confirmers === 0
                ? 'Nobody can confirm this now. It needs an active user who may confirm cancelling a bank payment file (by default a Manager), and not the person who asked. The Administrator can add one in Users & Roles.'
                : c.requestedByMe
                  ? 'You asked for this, so someone else has to confirm it. By default that is a Manager.'
                  : 'Someone who may confirm cancelling a bank payment file has to decide. By default that is a Manager.'}
            </p>
          )}
        </>
      )}
    </section>
  )
}

/* One bank payment file: what is in it, download it, and cancel it with two people (Bank-File-Addendum). */
export function BankFileDetailPage() {
  const id = Number(useParams().id)
  const qc = useQueryClient()
  const { toast } = useToast()
  const { can } = useAuth()
  const canEdit = can('bankFiles', 'edit')
  const canDecide = can('bankFilesCancel', 'approve')
  const [step, setStep] = useState<Step | null>(null)
  const [reason, setReason] = useState('')

  const q = useQuery({ queryKey: ['bank-files', 'file', id], queryFn: () => getBankFile(id), enabled: Number.isInteger(id) && id > 0 })
  const refresh = () => qc.invalidateQueries({ queryKey: ['bank-files'] })

  const download = useMutation({
    mutationFn: async (format: BankFileFormat) => saveBlob(downloadName(q.data!, format), await downloadBankFile(id, format)),
    onSuccess: () => void refresh(),
    onError: (err) => {
      toast(err.message, 'danger')
      void refresh()
    },
  })
  const act = useMutation({
    mutationFn: (s: Step) => (s === 'request' ? requestCancel(id, reason.trim()) : s === 'confirm' ? confirmCancel(id) : refuseCancel(id, reason.trim())),
    onSuccess: (_, s) => {
      toast(s === 'request' ? 'Cancel asked for. A second person has to confirm it.' : s === 'confirm' ? 'File cancelled' : 'Cancel refused')
      setStep(null)
      void refresh()
    },
    onError: () => void refresh(),
  })
  const open = (s: Step) => {
    act.reset()
    setReason('')
    setStep(s)
  }

  const crumbs = [{ label: 'Home', to: '/dashboard' }, { label: 'Bank Payment Files', to: '/bank-files' }, { label: q.data?.number ?? 'File' }]
  if (!Number.isInteger(id) || id <= 0 || q.isError) {
    return (
      <div>
        <PageHeader title="Bank payment file" breadcrumb={crumbs} />
        <ErrorState title="Couldn't load this file" description={q.error?.message ?? 'No such bank payment file.'} onRetry={() => void q.refetch()} />
      </div>
    )
  }
  if (q.isPending) {
    return (
      <div className="flex items-center justify-center py-24" role="status" aria-label="Loading the file">
        <Loader2 className="size-6 animate-spin text-text-muted" aria-hidden />
      </div>
    )
  }

  const file = q.data
  const active = file.status === 'active'
  const TEXT: Record<Step, { title: string; message: string; button: string }> = {
    request: {
      title: `Ask to cancel ${file.number}?`,
      message: `${downloadText(file)} A second person has to confirm. Until then the file can’t be downloaded and its payments stay in it.`,
      button: 'Ask to cancel',
    },
    confirm: {
      title: `Cancel ${file.number}?`,
      message: `${downloadText(file)} After this its ${file.count} payment(s) can go into a new file. This can’t be undone.`,
      button: 'Cancel the file',
    },
    refuse: { title: `Refuse to cancel ${file.number}?`, message: 'The file stays active and can be downloaded again.', button: 'Refuse' },
  }

  return (
    <div>
      <PageHeader
        title={file.number}
        breadcrumb={crumbs}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            {PAYEE_LABEL[file.type]}, {file.period}
            <StatusBadge tone={STATUS[file.status].tone}>{STATUS[file.status].label}</StatusBadge>
          </span>
        }
        actions={
          canEdit && active ? (
            <>
              <Button variant="secondary" onClick={() => open('request')}>
                <Ban className="size-4" /> Ask to cancel
              </Button>
              <Button variant="secondary" onClick={() => download.mutate('csv')} loading={download.isPending && download.variables === 'csv'} disabled={download.isPending}>
                <FileText className="size-4" /> Download CSV
              </Button>
              <Button onClick={() => download.mutate('xlsx')} loading={download.isPending && download.variables === 'xlsx'} disabled={download.isPending}>
                <FileSpreadsheet className="size-4" /> Download Excel
              </Button>
            </>
          ) : undefined
        }
      />
      <PaysNobodyNotice />
      <CancelPanel file={file} canDecide={canDecide} onDecide={open} />

      <dl className="mb-4 grid gap-4 rounded-[var(--radius-lg)] bg-surface px-5 py-4 shadow-[var(--shadow-1)] sm:grid-cols-2 lg:grid-cols-4">
        <Fact label="Total">
          <span className="tabular text-xl font-semibold" data-testid="file-total">
            {formatCurrency(file.total)}
          </span>
        </Fact>
        <Fact label="Payments">
          <span className="tabular-nums">{file.count}</span>
        </Fact>
        <Fact label="Created">
          {file.createdBy}, {formatDateTime(file.createdAt)}
        </Fact>
        <Fact label="Downloaded">
          {file.downloads.lastAt ? (
            <>
              {file.downloads.count} time{file.downloads.count === 1 ? '' : 's'}, last by {file.downloads.lastBy}, {formatDateTime(file.downloads.lastAt)}
            </>
          ) : (
            'Not yet'
          )}
        </Fact>
      </dl>

      {canEdit && active && (
        <p className="mb-4 text-[13px] text-text-muted">
          Upload the file as it is. Don’t open the CSV in Excel and save it again: Excel removes the zeros at the start of account
          numbers. Every download is recorded in the audit log.
        </p>
      )}

      <h2 className="mb-2 text-base font-semibold text-text-heading">Payments ({file.count})</h2>
      <p className="mb-2 text-[13px] text-text-muted">As they were when the file was created. Later changes to a person’s bank details don’t change this file.</p>
      <DataTable columns={lineColumns} rows={file.lines} rowKey={(l) => String(l.position)} valign="top" />

      {file.leftOut.length > 0 && (
        <>
          <h2 className="mb-2 mt-8 text-base font-semibold text-text-heading">Left out ({file.leftOut.length})</h2>
          <DataTable columns={leftOutColumns} rows={file.leftOut.map((x, i) => ({ ...x, key: String(i) }))} rowKey={(x) => x.key} valign="top" />
        </>
      )}

      {step && (
        <LightConfirmModal
          open
          onClose={() => setStep(null)}
          onConfirm={() => act.mutate(step)}
          title={TEXT[step].title}
          message={TEXT[step].message}
          confirmLabel={TEXT[step].button}
          cancelLabel="Back"
          tone={step === 'confirm' ? 'danger' : 'default'}
          loading={act.isPending}
          confirmDisabled={step !== 'confirm' && !reason.trim()}
        >
          {step !== 'confirm' && (
            <Textarea
              label="Reason (required)"
              hint="Shown in the audit log. Don’t write an account number."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={500}
              rows={3}
            />
          )}
          {act.isError && (
            <p role="alert" className="mt-2 text-sm text-danger-fg">
              {act.error.message}
            </p>
          )}
        </LightConfirmModal>
      )}
    </div>
  )
}
