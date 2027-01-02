import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Combobox } from '@/components/ui/Combobox'
import { ErrorState } from '@/components/data/ErrorState'
import { useToast } from '@/components/ui/Toast'
import * as employeesService from '@/services/employees'
import { formatCurrency } from '@/lib/format'
import { currentMonth } from '@/lib/month'
import { defaultStartMonth, planInstallment, planValueError, type PlanValue } from '@/features/advances/advance-plan'
import { RepaymentPlanFields } from '@/features/advances/RepaymentPlanFields'
import { limitLine } from '@/features/advances/advance-limit'
import { useDebounced } from '@/hooks/useDebounced'
import { moneyMessage, useInputLimits } from '@/lib/input-limits'

/*
  New salary advance request, entered by staff on an employee's behalf
  (e.g. a request made on paper or in person). No money moves here — the
  request lands as Pending and only affects pay after EMP-10 approval,
  so unlike EST-06 this is a plain submit, not a HighStakesConfirmFlow.
*/
export function AdvanceRequestPage() {
  const navigate = useNavigate()
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const limits = useInputLimits()

  const { data: employees, isPending, isError, refetch } = useQuery({ queryKey: ['employees'], queryFn: employeesService.list })

  const [employeeId, setEmployeeId] = useState('')
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [errors, setErrors] = useState<{ employee?: string; amount?: string; reason?: string; plan?: string }>({})
  const thisMonth = currentMonth()
  const [plan, setPlan] = useState<PlanValue>({ mode: 'single', installment: '', months: '', startMonth: defaultStartMonth(thisMonth) })
  const { data: rules } = useQuery({ queryKey: ['employees', 'advances', 'rules'], queryFn: employeesService.getAdvanceRules })
  const maxMonths = rules?.maxInstallmentMonths ?? 6

  const employee = (employees ?? []).find((e) => e.id === employeeId)
  const activeEmployees = (employees ?? []).filter((e) => e.status === 'Active').sort((a, b) => a.name.localeCompare(b.name))
  // the same balance payroll recovers from (backend advance-balance.ts)
  const { data: balance } = useQuery({
    queryKey: ['employees', 'advances', 'employee', employeeId],
    queryFn: () => employeesService.getEmployeeAdvances(employeeId),
    enabled: !!employeeId,
  })
  const parsedAmount = Number(amount)
  // the limit as the server works it out (Active only, one open advance, the cap) — shown before
  // submitting; the same rule runs again on submit and at approval
  const limitAmount = useDebounced(parsedAmount > 0 ? parsedAmount : 0, 300)
  const { data: limit } = useQuery({
    queryKey: ['employees', 'advances', 'limit', employeeId, limitAmount],
    queryFn: () => employeesService.getAdvanceLimit(employeeId, limitAmount || undefined),
    enabled: !!employeeId,
    // while the amount settles, keep showing this employee's last answer — never another employee's
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[3] === employeeId ? prev : undefined),
  })
  const line = employeeId ? limitLine(limit) : null
  const refused = !!limit?.refusal && !!employeeId

  const requestMutation = useMutation({
    mutationFn: () =>
      employeesService.requestAdvance({
        employeeId,
        amount: parsedAmount,
        reason,
        repayment: plan.mode,
        installmentAmount: plan.mode === 'installments' ? planInstallment(parsedAmount, plan) : undefined,
        startMonth: plan.startMonth,
      }),
    onSuccess: () => {
      toast(`Advance request of ${formatCurrency(parsedAmount)} for ${employee?.name} submitted for approval`)
      void queryClient.invalidateQueries({ queryKey: ['employees', 'advances'] })
      navigate('/employees/advances')
    },
    onError: (err) => toast(err instanceof Error ? err.message : 'Could not submit this advance request', 'danger'),
  })

  const validate = () => {
    const next: typeof errors = {}
    if (!employeeId) next.employee = 'Select an employee'
    if (!amount || Number.isNaN(parsedAmount) || parsedAmount <= 0) next.amount = 'Enter a positive amount'
    else {
      const money = moneyMessage(parsedAmount, 'Amount', limits?.effective.salaryAdvanceRs, limits)
      if (money) next.amount = money
    }
    if (!reason.trim()) next.reason = 'Reason is required'
    const planProblem = parsedAmount > 0 ? planValueError(parsedAmount, plan, maxMonths) : null
    if (planProblem) next.plan = planProblem
    setErrors(next)
    return Object.keys(next).length === 0
  }

  const submit = () => {
    if (!validate()) return
    requestMutation.mutate()
  }

  if (isPending) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="size-6 animate-spin text-text-muted" aria-hidden />
      </div>
    )
  }

  if (isError) {
    return <ErrorState title="Couldn't load employees" description="Something went wrong fetching the employee roster." onRetry={() => void refetch()} />
  }

  return (
    <div>
      <PageHeader
        title="New Advance Request"
        breadcrumb={[
          { label: 'Home', to: '/dashboard' },
          { label: 'Salary Advances', to: '/employees/advances' },
          { label: 'New Request' },
        ]}
      />

      <Card className="max-w-xl">
        <div className="flex flex-col gap-5">
          <Combobox
            label="Employee"
            placeholder="Search by name or employee ID…"
            noun="employees"
            items={activeEmployees}
            value={employeeId}
            onChange={setEmployeeId}
            getKey={(e) => e.id}
            getLabel={(e) => e.name}
            getMeta={(e) => `${e.id} · ${e.role}`}
            error={errors.employee}
            hint={employeeId && balance ? <span>Outstanding advances: {formatCurrency(balance.outstanding)}</span> : undefined}
          />
          <div className="flex flex-col gap-1.5">
            <Input
              label="Amount (Rs.)"
              type="number"
              min="0"
              inputMode="numeric"
              value={amount}
              error={errors.amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="15000"
            />
            {line && (
              <p
                role="status"
                data-testid="advance-limit"
                className={line.refused ? 'text-[13px] font-medium text-danger-fg' : 'text-[13px] text-text-muted'}
              >
                {line.text}
              </p>
            )}
          </div>
          <Input
            label="Reason"
            value={reason}
            error={errors.reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Medical expenses"
          />
          <RepaymentPlanFields amount={parsedAmount} value={plan} onChange={setPlan} maxMonths={maxMonths} firstMonth={thisMonth} />
          <p className="text-xs text-text-muted">
            The request is recorded as Pending and deducted from salary only after approval. Each month deducts at most{' '}
            {rules?.advanceDeductionCapPct ?? 50}% of that month's gross; anything it can't take carries forward.
          </p>

          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button variant="secondary" onClick={() => navigate('/employees/advances')} disabled={requestMutation.isPending}>
              Cancel
            </Button>
            <Button
              size="lg"
              onClick={submit}
              loading={requestMutation.isPending}
              disabled={refused}
              title={refused ? limit?.refusal?.message : undefined}
            >
              Submit Request
            </Button>
          </div>
        </div>
      </Card>
    </div>
  )
}
