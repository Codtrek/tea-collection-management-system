import { EmployeeAttendanceTab } from './EmployeeAttendanceTab'
import { EmployeePerformanceTab } from '@/features/performance/EmployeePerformanceTab'
import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Pencil, UserX, CalendarPlus, Loader2 } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { EmployeePayTab } from './EmployeePayTab'
import { DetailPageWithTabs } from '@/components/patterns/DetailPageWithTabs'
import { LightConfirmModal } from '@/components/patterns/LightConfirmModal'
import { DataTable, type Column } from '@/components/data/DataTable'
import { Button } from '@/components/ui/Button'
import { Select } from '@/components/ui/Select'
import { StatusBadge, type BadgeTone } from '@/components/ui/StatusBadge'
import { EmptyState } from '@/components/data/EmptyState'
import { ErrorState } from '@/components/data/ErrorState'
import { useToast } from '@/components/ui/Toast'
import { useAuth } from '@/context/AuthContext'
import * as employeesService from '@/services/employees'
import { AgentCollectionsTab } from './AgentCollectionsTab'
import { AgentFertilizerTab } from './AgentFertilizerTab'
import { AgentRoutesCard } from './AgentRoutesCard'
import { AgentRoutesTab } from './AgentRoutesTab'
import { ROUTES_TAB, showAgentRoutes } from './agent-routes'
import { netPay } from './calc'
import { COLLECTIONS_TAB, FERTILIZER_TAB, resolveEmployeeTab } from './links'
import { useEmployeeRoles } from './useEmployeeRoles'
import { Field, OptionalDate } from './EmployeeField'
import type { PayrollRow } from './types'
import { formatCurrency, formatDate, initials, maskAccount } from '@/lib/format'

const statusTone: Record<string, BadgeTone> = { Active: 'success', Suspended: 'warning', Inactive: 'danger' }

/* EMP-03 — DetailPageWithTabs: Overview | Employment | Bank | Attendance History | Salary History | Documents. */
export function EmployeeDetailPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { toast } = useToast()
  const { can, level } = useAuth()
  const queryClient = useQueryClient()
  const [deactivating, setDeactivating] = useState(false)
  // `?tab=collections` (the dispatch board's "View history") opens that tab directly. Derived from
  // the URL on every render, not seeded once, so a same-page navigation still switches the tab.
  const [searchParams, setSearchParams] = useSearchParams()
  const { agentRole } = useEmployeeRoles()

  // Administrator sees bank unmasked; Officer/Manager see it masked (§13 field-level sensitivity).
  const unmask = level('employees') === 'approve'
  const canManage = can('employees', 'approve')

  const {
    data: employee,
    isPending,
    isError,
    refetch,
  } = useQuery({
    queryKey: ['employee', id],
    queryFn: () => employeesService.getById(id!),
    enabled: !!id,
  })
  // Attendance/payroll have no "for this employee" endpoint yet — fetch the
  // (dev-scale) full lists and filter client-side, same as Estates' pattern.
  const { data: allPayroll } = useQuery({ queryKey: ['employees', 'payroll'], queryFn: () => employeesService.listPayroll() })
  // the same balance the Salary Advances page and payroll use (backend advance-balance.ts)
  const { data: advances } = useQuery({
    queryKey: ['employees', 'advances', 'employee', id],
    queryFn: () => employeesService.getEmployeeAdvances(id!),
    enabled: !!id && can('advances', 'view'),
  })

  const deactivateMutation = useMutation({
    mutationFn: (employeeId: string) => employeesService.deactivate(employeeId),
    onSuccess: (updated) => {
      toast(`${updated.name} deactivated`, 'warning')
      setDeactivating(false)
      void queryClient.invalidateQueries({ queryKey: ['employee', id] })
      void queryClient.invalidateQueries({ queryKey: ['employees'] })
      navigate('/employees')
    },
    onError: (err) => toast(err instanceof Error ? err.message : 'Could not deactivate this employee', 'danger'),
  })

  if (isPending) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="size-6 animate-spin text-text-muted" aria-hidden />
      </div>
    )
  }

  if (isError || !employee) {
    return <ErrorState title="Employee not found" description={`No employee with ID “${id}”.`} onRetry={() => void refetch()} />
  }

  const payroll = (allPayroll ?? []).filter((p) => p.employeeId === employee.id)


  const payrollColumns: Column<PayrollRow>[] = [
    { key: 'period', header: 'Period' },
    { key: 'gross', header: 'Gross', align: 'right', render: (p) => formatCurrency(p.gross) },
    { key: 'net', header: 'Net Pay', align: 'right', render: (p) => formatCurrency(netPay(p)) },
    { key: 'status', header: 'Status', render: (p) => <StatusBadge tone={p.status === 'Processed' ? 'success' : 'warning'}>{p.status}</StatusBadge> },
  ]

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div className="flex items-center gap-4">
        <span className="flex size-16 items-center justify-center rounded-full bg-brand-soft text-xl font-semibold text-primary">
          {initials(employee.name)}
        </span>
        <div>
          <h2 className="text-lg font-semibold text-text-heading">{employee.name}</h2>
          <p className="id text-[13px] text-text-muted">{employee.id} · {employee.role}</p>
          <div className="mt-1.5 flex gap-2">
            <StatusBadge tone={statusTone[employee.status]}>{employee.status}</StatusBadge>
            <StatusBadge tone="submitted">{employee.department}</StatusBadge>
          </div>
        </div>
      </div>
      {canManage && (
        // wraps on a narrow screen instead of pushing Deactivate out of the card (#288 #14)
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={() => navigate(`/employees/${employee.id}/edit`)}>
            <Pencil className="size-4" /> Edit
          </Button>
          <Button variant="secondary" size="sm" onClick={() => navigate('/employees/attendance/entry')}>
            <CalendarPlus className="size-4" /> Record Attendance
          </Button>
          {employee.status === 'Active' && (
            <Button variant="danger" size="sm" onClick={() => setDeactivating(true)}>
              <UserX className="size-4" /> Deactivate
            </Button>
          )}
        </div>
      )}
    </div>
  )

  const isAgent = !!agentRole && employee.role === agentRole
  const canSeeCollections = can('employees', 'view') && can('collection', 'view')
  const canSeeFertilizer = can('employees', 'view') && can('fertilizer', 'view')
  // an agent's routes: Tea Collecting Agents only, for viewers with employees AND routes access
  const showRoutes = showAgentRoutes(isAgent, can)

  const tabs = [
    {
      id: 'overview',
      label: 'Overview',
      content: (
        <div className="flex flex-col gap-4">
          <div className="rounded-[var(--radius-lg)] bg-surface p-6 shadow-[var(--shadow-1)]">
            <dl className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="NIC" value={employee.nic} />
              <Field label="Date of birth" value={<OptionalDate value={employee.dob} />} />
              <Field label="Contact" value={employee.contact} />
              <Field label="Address" value={employee.address} />
              <Field label="Employment type" value={employee.employmentType} />
              <Field label="System login" value={employee.hasLogin ? 'Enabled' : 'HR record only'} />
              {advances && (
                <Field
                  label="Outstanding advances"
                  value={
                    <Link to={`/employees/advances?tab=all&range=custom&q=${encodeURIComponent(employee.name)}`} className="tabular text-primary hover:underline">
                      {formatCurrency(advances.outstanding)}
                    </Link>
                  }
                />
              )}
            </dl>
          </div>
          {showRoutes && <AgentRoutesCard employeeId={employee.id} canAssign={can('routes', 'edit')} />}
        </div>
      ),
    },
    {
      id: 'employment',
      label: 'Employment',
      content: (
        <div className="rounded-[var(--radius-lg)] bg-surface p-6 shadow-[var(--shadow-1)]">
          <dl className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Role" value={employee.role} />
            <Field label="Department" value={employee.department} />
            <Field label="Hire date" value={<OptionalDate value={employee.hireDate} />} />
            {employee.rates && (
              <Field
                label="Pay rates (Rs./hr)"
                value={`Day ${employee.rates.day} · Day OT ${employee.rates.dayOt} · Night ${employee.rates.night} · Night OT ${employee.rates.nightOt}`}
              />
            )}
          </dl>
          {employee.lastUpdatedBy && (
            <p className="mt-6 border-t border-border pt-4 text-xs text-text-muted">
              Last updated by {employee.lastUpdatedBy} on {employee.lastUpdatedOn && formatDate(employee.lastUpdatedOn)}
            </p>
          )}
        </div>
      ),
    },
    ...(showRoutes ? [{ id: ROUTES_TAB, label: 'Routes', content: <AgentRoutesTab employeeId={employee.id} /> }] : []),
    // Collection history exists only for Tea Collecting Agents, and only for viewers who may see
    // both employees and collection data (the server enforces the same rule).
    ...(isAgent && canSeeCollections
      ? [{ id: COLLECTIONS_TAB, label: 'Collections', content: <AgentCollectionsTab employeeId={employee.id} /> }]
      : []),
    // the fertilizer the agent took out on their stops — same rule, with Fertilizer access instead
    ...(isAgent && canSeeFertilizer
      ? [{ id: FERTILIZER_TAB, label: 'Fertilizer deliveries', content: <AgentFertilizerTab employeeId={employee.id} /> }]
      : []),
    {
      id: 'bank',
      label: 'Bank Details',
      content: (
        <div className="rounded-[var(--radius-lg)] bg-surface p-6 shadow-[var(--shadow-1)]">
          <p className="mb-4 text-sm text-text-muted">Paid by {employee.paymentMethod === 'cash' ? 'cash' : 'bank transfer'}</p>
          {employee.bank.account ? (
            <dl className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Bank" value={employee.bank.bank} />
              <Field label="Branch" value={employee.bank.branch} />
              <Field label="Account" value={<span className="id">{unmask ? employee.bank.account : maskAccount(employee.bank.account)}</span>} />
            </dl>
          ) : (
            <p className={`text-sm ${employee.paymentMethod === 'cash' ? 'text-text-muted' : 'text-danger-fg'}`}>
              {employee.paymentMethod === 'cash'
                ? 'No bank details on file — not needed, this employee is paid in cash.'
                : "No bank details on file — payroll can't be processed for them until they're added (or they're excluded from a run with a reason)."}
            </p>
          )}
        </div>
      ),
    },
    {
      id: 'attendance',
      label: 'Attendance & Leave',
      content: <EmployeeAttendanceTab employeeId={employee.id} />,
    },
    {
      id: 'salary',
      label: 'Salary History',
      content: (
        <DataTable
          columns={payrollColumns}
          rows={payroll}
          rowKey={(p) => p.id}
          onRowClick={(p) => navigate(`/employees/payroll/${p.id}/payslip`)}
          emptyState={<EmptyState title="No payslips yet" description="Processed payroll appears here." />}
        />
      ),
    },
    // Administration-Addendum §6 — pay history (payRates: view)
    ...(can('payRates', 'view')
      ? [
          {
            id: 'pay',
            label: 'Pay',
            content: (
              <EmployeePayTab
                employeeId={employee.id}
                actions={
                  can('payRates', 'edit') && employee.status === 'Active' ? (
                    <Button variant="secondary" onClick={() => navigate(`/employees/pay-rates/change?employee=${employee.id}`)}>
                      Change pay
                    </Button>
                  ) : undefined
                }
              />
            ),
          },
        ]
      : []),
    // Performance-Addendum §5 — Manager and Administrator only (data-driven)
    ...(can('performance', 'view') ? [{ id: 'performance', label: 'Performance', content: <EmployeePerformanceTab employeeId={employee.id} /> }] : []),
    { id: 'documents', label: 'Documents', content: <EmptyState title="No documents uploaded" description="NIC copy and photo appear here." /> },
  ]

  return (
    <div>
      <PageHeader title={employee.name} breadcrumb={[{ label: 'Home', to: '/dashboard' }, { label: 'Employees', to: '/employees' }, { label: employee.name }]} />
      <DetailPageWithTabs
        header={header}
        tabs={tabs}
        activeTab={resolveEmployeeTab(
          searchParams.get('tab'),
          tabs.map((t) => t.id),
        )}
        onTabChange={(tab) => setSearchParams(tab === 'overview' ? {} : { tab }, { replace: true })}
      />

      <LightConfirmModal
        open={deactivating}
        onClose={() => setDeactivating(false)}
        onConfirm={() => deactivateMutation.mutate(employee.id)}
        loading={deactivateMutation.isPending}
        tone="danger"
        title="Deactivate employee"
        confirmLabel="Deactivate"
        message={<>Deactivating <strong>{employee.name}</strong> revokes system access and removes them from active rosters. Historical records remain intact.</>}
      >
        <Select label="Reason" placeholder="Select a reason" options={[{ value: 'resigned', label: 'Resigned' }, { value: 'terminated', label: 'Terminated' }, { value: 'other', label: 'Other' }]} />
      </LightConfirmModal>
    </div>
  )
}
