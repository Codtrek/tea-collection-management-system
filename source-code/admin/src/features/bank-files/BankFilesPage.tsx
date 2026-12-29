import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { Landmark, Loader2, Plus } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { DataTable, type Column } from '@/components/data/DataTable'
import { EmptyState } from '@/components/data/EmptyState'
import { ErrorState } from '@/components/data/ErrorState'
import { Button } from '@/components/ui/Button'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { useAuth } from '@/context/AuthContext'
import { formatCurrency, formatDate, formatDateTime } from '@/lib/format'
import { periodOf } from '@/lib/month'
import { getBankFileSettings, listBankFiles } from '@/services/bank-files'
import { PAYEE_LABEL, STATUS } from './bank-file-view'
import { StartMonthModal } from './StartMonthModal'
import type { BankFile } from './types'

const columns: Column<BankFile>[] = [
  { key: 'number', header: 'File', minWidth: 100, sortable: true, sortValue: (f) => f.id, render: (f) => <span className="id font-medium">{f.number}</span> },
  { key: 'type', header: 'For', minWidth: 120, sortable: true, sortValue: (f) => f.type, render: (f) => PAYEE_LABEL[f.type] },
  { key: 'month', header: 'Month', minWidth: 130, sortable: true, sortValue: (f) => f.month, render: (f) => f.period },
  { key: 'count', header: 'Payments', align: 'right', render: (f) => <span className="tabular-nums">{f.count}</span> },
  { key: 'total', header: 'Total', align: 'right', minWidth: 120, sortable: true, sortValue: (f) => f.total, render: (f) => <span className="font-medium">{formatCurrency(f.total)}</span> },
  { key: 'status', header: 'Status', minWidth: 130, render: (f) => <StatusBadge tone={STATUS[f.status].tone}>{STATUS[f.status].label}</StatusBadge> },
  {
    key: 'created',
    header: 'Created',
    minWidth: 170,
    render: (f) => (
      <div>
        <p>{f.createdBy}</p>
        <p className="text-xs text-text-muted">{formatDateTime(f.createdAt)}</p>
      </div>
    ),
  },
  {
    key: 'downloads',
    header: 'Downloaded',
    minWidth: 150,
    render: (f) =>
      f.downloads.lastAt ? (
        <div>
          <p className="tabular-nums">{f.downloads.count} time{f.downloads.count === 1 ? '' : 's'}</p>
          <p className="text-xs text-text-muted">last {formatDateTime(f.downloads.lastAt)}</p>
        </div>
      ) : (
        <span className="text-text-muted">Not yet</span>
      ),
  },
]

/* Every bank payment file of the factory, and the first month one can be made for (Bank-File-Addendum). */
export function BankFilesPage() {
  const navigate = useNavigate()
  const { can } = useAuth()
  const canCreate = can('bankFiles', 'edit')
  const canSetStart = can('bankFiles', 'approve')
  const [editingStart, setEditingStart] = useState(false)
  const files = useQuery({ queryKey: ['bank-files', 'list'], queryFn: listBankFiles })
  const settings = useQuery({ queryKey: ['bank-files', 'settings'], queryFn: getBankFileSettings })

  if (files.isPending || settings.isPending) {
    return (
      <div className="flex items-center justify-center py-24" role="status" aria-label="Loading the bank payment files">
        <Loader2 className="size-6 animate-spin text-text-muted" aria-hidden />
      </div>
    )
  }
  if (files.isError || settings.isError) {
    return (
      <ErrorState
        title="Couldn't load the bank payment files"
        onRetry={() => {
          void files.refetch()
          void settings.refetch()
        }}
      />
    )
  }

  const { startMonth, setBy, setAt } = settings.data

  return (
    <div>
      <PageHeader
        title="Bank Payment Files"
        breadcrumb={[{ label: 'Home', to: '/dashboard' }, { label: 'Bank Payment Files' }]}
        description="Final settlements and payroll paid by bank transfer, as a file to upload to your bank."
        actions={
          canCreate && startMonth ? (
            <Button onClick={() => navigate('/bank-files/new')}>
              <Plus className="size-4" /> New bank file
            </Button>
          ) : undefined
        }
      />

      <section
        aria-label="Start month"
        className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-lg)] bg-surface px-5 py-4 shadow-[var(--shadow-1)]"
      >
        <div className="min-w-0 flex-[1_1_18rem]">
          <p className="text-sm font-medium text-text-heading">
            {startMonth ? `Start month: ${periodOf(startMonth)}` : 'The start month isn’t set yet'}
          </p>
          <p className="mt-0.5 max-w-2xl text-[13px] text-text-muted">
            {startMonth
              ? `Files can be made for this month and later. Set by ${setBy} on ${formatDate(setAt!)}.`
              : `No bank payment file can be made until ${canSetStart ? 'you choose' : 'the Administrator chooses'} the first month to pay with a file. Payments from earlier months may already have been paid by hand.`}
          </p>
        </div>
        {canSetStart && (
          <Button size="sm" variant={startMonth ? 'secondary' : 'primary'} onClick={() => setEditingStart(true)}>
            {startMonth ? 'Change' : 'Set the start month'}
          </Button>
        )}
      </section>

      <DataTable
        columns={columns}
        rows={files.data}
        rowKey={(f) => String(f.id)}
        valign="top"
        onRowClick={(f) => navigate(`/bank-files/${f.id}`)}
        emptyState={
          <EmptyState
            icon={<Landmark className="size-6" strokeWidth={1.5} />}
            title="No bank payment files yet"
            description="Files you make from Payment Settlements or Payroll are listed here."
          />
        }
        actions={(f) => (
          <Button size="sm" variant="secondary" aria-label={`View ${f.number}`} onClick={() => navigate(`/bank-files/${f.id}`)}>
            View
          </Button>
        )}
      />
      {editingStart && <StartMonthModal current={startMonth} onClose={() => setEditingStart(false)} />}
    </div>
  )
}
