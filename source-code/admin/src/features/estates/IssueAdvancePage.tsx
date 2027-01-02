import { useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Combobox } from '@/components/ui/Combobox'
import { HighStakesConfirmFlow } from '@/components/patterns/HighStakesConfirmFlow'
import { useToast } from '@/components/ui/Toast'
import { useAuth } from '@/context/AuthContext'
import * as estatesService from '@/services/estates'
import { currentMonth } from '@/lib/month'
import { defaultStartMonth, planInstallment, planLabel, planValueError, scheduleText, previewSchedule, type PlanValue } from '@/features/advances/advance-plan'
import { RepaymentPlanFields } from '@/features/advances/RepaymentPlanFields'
import { limitLine } from '@/features/advances/advance-limit'
import { useDebounced } from '@/hooks/useDebounced'
import { estateOptionMeta, estateSearchText, INACTIVE_REASON } from './estate-picker'
import { formatCurrency } from '@/lib/format'
import { moneyMessage, useInputLimits } from '@/lib/input-limits'

/*
  EST-06 — Issue Advance Payment. Real money leaves the factory immediately
  (unlike EMP-10 salary advances, which only move at payroll), so this uses
  the full HighStakesConfirmFlow, not a LightConfirmModal.
*/
export function IssueAdvancePage() {
  const navigate = useNavigate()
  const { toast } = useToast()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const limits = useInputLimits()
  const [params] = useSearchParams()
  const location = useLocation()
  // Back to wherever the form was opened from (/estates, EST-03, the advances list); a direct
  // link with no in-app history falls back to the list.
  const cancel = () => (location.key !== 'default' ? navigate(-1) : navigate('/estates/advances'))

  const { data: estates } = useQuery({ queryKey: ['estates'], queryFn: estatesService.list })

  const [estateId, setEstateId] = useState(params.get('estate') ?? '')
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [errors, setErrors] = useState<{ estate?: string; amount?: string; reason?: string }>({})
  const [confirming, setConfirming] = useState(false)
  const firstMonth = defaultStartMonth(currentMonth())
  const [plan, setPlan] = useState<PlanValue>({ mode: 'single', installment: '', months: '', startMonth: firstMonth })

  // every estate owner, A–Z by estate name; inactive ones are listed but can't be picked
  const allEstates = [...(estates ?? [])].sort((a, b) => a.estateName.localeCompare(b.estateName))
  const estate = allEstates.find((e) => e.id === estateId && e.status === 'Active')
  // a pre-filled (?estate=) owner the picker can't offer — say so rather than show a silent blank
  const inactive = !estate ? (estates ?? []).find((e) => e.id === estateId) : undefined
  const estateError = errors.estate ?? (inactive ? `${inactive.estateName} is ${inactive.status} — advances go to active estate owners only` : undefined)
  const parsedAmount = Number(amount)

  // the picked estate's open advance balance, 3-period average net and the plan limits (§4),
  // plus the issuing limits for the typed amount and the self-issue check — worked out by the
  // server, which runs the same rules again on Issue
  const { data: context } = useQuery({
    queryKey: ['estates', 'advance-context', estate?.id],
    queryFn: () => estatesService.getAdvanceContext(estate!.id),
    enabled: !!estate,
  })
  const limitAmount = useDebounced(parsedAmount > 0 ? parsedAmount : 0, 300)
  const { data: limitCheck } = useQuery({
    queryKey: ['estates', 'advance-limit', estate?.id, limitAmount],
    queryFn: () => estatesService.getAdvanceLimit(estate!.id, limitAmount || undefined),
    enabled: !!estate,
    // while the amount settles, keep showing this estate's last answer — never another estate's
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[2] === estate?.id ? prev : undefined),
  })
  const check = estate ? limitCheck : undefined
  const line = check ? limitLine(check.limit) : null
  const blockedBy = check ? (check.selfIssue.blocked ? check.selfIssue.reason : (check.limit.refusal?.message ?? null)) : null
  const maxMonths = context?.maxInstallmentMonths ?? 6
  const installment = parsedAmount > 0 ? planInstallment(parsedAmount, plan) : 0
  const planProblem = parsedAmount > 0 ? planValueError(parsedAmount, plan, maxMonths) : null
  const warnAbove = context?.averageNetRs != null ? (context.averageNetRs * context.netWarnPct) / 100 : null
  const installmentTooHigh = warnAbove !== null && installment > warnAbove
  const planSummary =
    parsedAmount > 0 && !planProblem
      ? `${planLabel({ installment, months: Math.max(1, Math.ceil(parsedAmount / Math.max(1, installment))) })} — ${scheduleText(previewSchedule(parsedAmount, installment, plan.startMonth))}`
      : ''

  const validate = () => {
    const next: typeof errors = {}
    if (!estate) next.estate = inactive ? INACTIVE_REASON : 'Select an estate owner'
    if (!amount || Number.isNaN(parsedAmount) || parsedAmount <= 0) next.amount = 'Enter a positive amount'
    else {
      const money = moneyMessage(parsedAmount, 'Amount', limits?.effective.estateAdvanceRs, limits)
      if (money) next.amount = money
    }
    if (!reason.trim()) next.reason = 'Reason is required'
    if (planProblem) next.amount = next.amount ?? planProblem
    setErrors(next)
    return Object.keys(next).length === 0
  }

  const issueMutation = useMutation({
    mutationFn: () =>
      estatesService.issueAdvance({
        estateId,
        amount: parsedAmount,
        reason,
        installmentAmount: plan.mode === 'installments' ? installment : undefined,
        startMonth: plan.startMonth,
      }),
    onSuccess: (issued) => {
      // Audit trail entry per the module doc.
      toast(`Advance of ${formatCurrency(parsedAmount)} issued to ${estate?.estateName} by ${user?.name}`)
      void queryClient.invalidateQueries({ queryKey: ['estates', 'advances'] })
      navigate(`/estates/advances?highlight=${encodeURIComponent(issued.id)}`)
    },
    onError: (err) => {
      setConfirming(false)
      toast(err instanceof Error ? err.message : 'Could not issue this advance', 'danger')
    },
  })

  return (
    <div>
      <PageHeader
        title="Issue Advance Payment"
        breadcrumb={[
          { label: 'Home', to: '/dashboard' },
          { label: 'Estate Owner Advances', to: '/estates/advances' },
          { label: 'New' },
        ]}
      />

      <Card className="max-w-xl">
        <div className="flex flex-col gap-5">
          <Combobox
            label="Estate owner"
            placeholder="Search estate, owner, EST- number or route…"
            noun="estate owners"
            items={allEstates}
            value={estateId}
            onChange={setEstateId}
            getKey={(e) => e.id}
            getLabel={(e) => e.estateName}
            getMeta={estateOptionMeta}
            getSearchText={estateSearchText}
            getDisabledReason={(e) => (e.status === 'Active' ? null : INACTIVE_REASON)}
            disabledBadge="Inactive"
            error={estateError}
          />
          <Input
            label="Amount (Rs.)"
            type="number"
            min="0"
            inputMode="numeric"
            value={amount}
            error={errors.amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="50000"
          />
          {check?.selfIssue.blocked ? (
            <p role="alert" data-testid="advance-limit" className="-mt-3 text-[13px] font-medium text-danger-fg">
              {check.selfIssue.reason}
            </p>
          ) : (
            line && (
              <p
                role="status"
                data-testid="advance-limit"
                className={line.refused ? '-mt-3 text-[13px] font-medium text-danger-fg' : '-mt-3 text-[13px] text-text-muted'}
              >
                {line.text}
              </p>
            )
          )}
          <Input
            label="Reason"
            value={reason}
            error={errors.reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Pre-season plucking labour costs"
          />
          {estate && context && (
            <div className="rounded-[var(--radius-md)] border border-border bg-surface-sunken/50 p-3 text-sm">
              <div className="flex justify-between gap-3">
                <span className="text-text-muted">Outstanding advances</span>
                <span className="tabular font-medium text-text">{formatCurrency(context.outstandingAdvanceRs)}</span>
              </div>
              <div className="mt-1 flex justify-between gap-3">
                <span className="text-text-muted">Average settlement net</span>
                <span className="tabular text-text">
                  {context.averageNetRs !== null ? formatCurrency(context.averageNetRs) : '—'}
                  <span className="block text-right text-xs text-text-muted">
                    {context.averagePeriods.length > 0 ? `last ${context.averagePeriods.length} processed` : 'no processed settlement yet'}
                  </span>
                </span>
              </div>
            </div>
          )}
          <RepaymentPlanFields
            amount={parsedAmount > 0 ? parsedAmount : 0}
            value={plan}
            onChange={setPlan}
            maxMonths={maxMonths}
            firstMonth={firstMonth}
            singleLabel="One deduction from the next settlement"
          />
          {installmentTooHigh && (
            <p className="rounded-[var(--radius-md)] border border-warning-fg/25 bg-warning-bg/60 p-3 text-sm text-text">
              <strong className="text-warning-fg">High for this estate</strong> — {formatCurrency(installment)} a period is more than{' '}
              {context?.netWarnPct}% of its average settlement net ({formatCurrency(context?.averageNetRs ?? 0)}). Whatever a settlement can't
              cover is carried forward.
            </p>
          )}
          {estate && !estate.bank.account && (
            <p className="rounded-[var(--radius-md)] border border-warning-fg/25 bg-warning-bg/60 p-3 text-sm text-text">
              <strong className="text-warning-fg">No bank details on file</strong> — this advance would need to be paid
              in cash and the estate stays excluded from settlement runs until bank details are added.
            </p>
          )}

          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button variant="secondary" onClick={cancel}>
              Cancel
            </Button>
            <Button
              size="lg"
              onClick={() => validate() && setConfirming(true)}
              disabled={!!blockedBy}
              title={blockedBy ?? undefined}
            >
              Issue Advance
            </Button>
          </div>
        </div>
      </Card>

      <HighStakesConfirmFlow
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={() => issueMutation.mutate()}
        loading={issueMutation.isPending}
        title="Confirm advance payment"
        amount={parsedAmount || 0}
        confirmLabel="Issue Advance"
        review={
          <div className="rounded-[var(--radius-md)] border border-border p-4">
            <div className="flex justify-between text-sm">
              <span className="text-text-muted">Estate owner</span>
              <span className="font-medium text-text">{estate?.estateName}</span>
            </div>
            <div className="mt-1 flex justify-between text-sm">
              <span className="text-text-muted">Reason</span>
              <span className="max-w-[60%] text-right text-text">{reason}</span>
            </div>
            <div className="mt-1 flex justify-between gap-3 text-sm">
              <span className="text-text-muted">Repayment</span>
              <span className="max-w-[70%] text-right text-text">{planSummary}</span>
            </div>
            <div className="mt-2 flex justify-between border-t border-border pt-2 text-sm">
              <span className="font-medium text-text">Amount to issue now</span>
              <span className="tabular font-semibold text-text-heading">{formatCurrency(parsedAmount || 0)}</span>
            </div>
            <p className="mt-2 text-xs text-text-muted">
              Money moves immediately and is deducted by this estate's settlements as planned. This cannot be undone.
            </p>
          </div>
        }
      />
    </div>
  )
}
