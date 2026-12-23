import { useState } from 'react'
import { Cloud, Loader2, MessageSquareText } from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { PageHeader } from '@/components/layout/PageHeader'
import { AdminGuard } from './AdminGuard'
import { Card, CardHeader, CardTitle } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Select } from '@/components/ui/Select'
import { Toggle } from '@/components/ui/Toggle'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { ErrorState } from '@/components/data/ErrorState'
import { useToast } from '@/components/ui/Toast'
import { ApiError } from '@/lib/api'
import * as adminService from '@/services/admin'

/*
  ADM-03 — system-level configuration, now backed by the `system_settings`
  table (GET/PUT /admin/settings). Localization is omitted entirely: the v1
  decision is an English-only web portal (§14). Integration cards are status
  display only — Cloudinary/SMS are configured outside the UI.
*/

const NOTIFICATION_TYPES = [
  { key: 'route-assigned', label: 'Route Assigned', hint: 'Agent gets their day’s route' },
  { key: 'advance-approved', label: 'Advance Approved', hint: 'Employee/estate advance decisions' },
  { key: 'fertilizer-expiry', label: 'Low / Expiring Fertilizer Stock', hint: 'Feeds the fertilizer expiry alerts' },
  { key: 'payment-processed', label: 'Payment Processed', hint: 'Settlement & payroll completion' },
  { key: 'weight-mismatch', label: 'Weight Mismatch Complaint', hint: 'Owner-reported discrepancies' },
]

const allOn = () => Object.fromEntries(NOTIFICATION_TYPES.map((n) => [n.key, true]))

/* Session & security (System Settings Part 2). The ranges match the server's (settings-schema.ts). */
const SECURITY_FIELDS = [
  {
    key: 'portalIdleMinutes',
    label: 'Sign out after inactivity (minutes)',
    min: 5,
    max: 240,
    fallback: 60,
    hint: 'Only clicks, typing and navigation count — not pages refreshing their data. A warning shows 2 minutes before. Applies at once to everyone signed in.',
  },
  {
    key: 'agentSessionDays',
    label: 'Agent app: stay signed in for (days)',
    min: 7,
    max: 90,
    fallback: 30,
    hint: 'Renewed each day the app is used. Shortening it applies at once: an agent away longer than the new length signs in again. Lengthening applies from each agent’s next renewal. Password change, deactivation and sign-out end it at once.',
  },
  {
    key: 'tempPasswordHours',
    label: 'Temporary passwords expire after (hours)',
    min: 1,
    max: 168,
    fallback: 72,
    hint: 'For new users, password resets and new agent logins. Applies to passwords issued from now on; ones already issued keep their expiry. An expired one is replaced with Reset password.',
  },
] as const
type SecurityKey = (typeof SECURITY_FIELDS)[number]['key']
const securityDefaults = () =>
  Object.fromEntries(SECURITY_FIELDS.map((f) => [f.key, String(f.fallback)])) as Record<SecurityKey, string>
const securityValid = (key: SecurityKey, v: string) => {
  const f = SECURITY_FIELDS.find((x) => x.key === key)!
  return /^\d+$/.test(v) && Number(v) >= f.min && Number(v) <= f.max
}

export function SystemSettingsPage() {
  const { toast } = useToast()
  const queryClient = useQueryClient()

  const { data: settings, isPending, isError, refetch } = useQuery({
    queryKey: ['admin', 'settings'],
    queryFn: adminService.getSettings,
  })

  const [enabled, setEnabled] = useState<Record<string, boolean>>(allOn())
  const [channel, setChannel] = useState('in-app')
  const [security, setSecurity] = useState<Record<SecurityKey, string>>(securityDefaults())
  // Finance-Reports-Addendum §7: how long the person who logged a daily expense may change it
  const [expenseWindow, setExpenseWindow] = useState('7')
  // Administration-Addendum §7: payroll rules for pay changes (blank minimum = not entered yet)
  const [standardHours, setStandardHours] = useState('8')
  const [minFactory, setMinFactory] = useState('')
  const [minOffice, setMinOffice] = useState('')
  // System Settings Part 2 PR 2: issuing limits (placeholders until the factory confirms them).
  // The server sends the figures it applies; it alone works out a limit from them.
  const [advMax, setAdvMax] = useState('')
  const [advPct, setAdvPct] = useState('')
  const [estMax, setEstMax] = useState('')
  const [seededFrom, setSeededFrom] = useState<unknown>(null)

  // Seed the form from server state when it arrives (and on refetch). React's
  // "adjust state during render" pattern — re-seeds when the query object ref
  // changes; no effect (which the set-state-in-effect lint forbids).
  if (settings && settings !== seededFrom) {
    setSeededFrom(settings)
    const notif = settings.notifications as Record<string, boolean> | undefined
    setEnabled({ ...allOn(), ...(notif ?? {}) })
    if (typeof settings.defaultChannel === 'string') setChannel(settings.defaultChannel)
    const sec = settings.security as Partial<Record<SecurityKey, unknown>> | undefined
    setSecurity(
      Object.fromEntries(
        SECURITY_FIELDS.map((f) => [f.key, typeof sec?.[f.key] === 'number' ? String(sec[f.key]) : String(f.fallback)]),
      ) as Record<SecurityKey, string>,
    )
    const exp = settings.expenses as { editWindowDays?: unknown } | undefined
    if (typeof exp?.editWindowDays === 'number') setExpenseWindow(String(exp.editWindowDays))
    const pay = settings.payroll as { standardHoursPerDay?: unknown; minimumDailyPay?: { factory?: unknown; office?: unknown } } | undefined
    if (typeof pay?.standardHoursPerDay === 'number') setStandardHours(String(pay.standardHoursPerDay))
    setMinFactory(typeof pay?.minimumDailyPay?.factory === 'number' ? String(pay.minimumDailyPay.factory) : '')
    setMinOffice(typeof pay?.minimumDailyPay?.office === 'number' ? String(pay.minimumDailyPay.office) : '')
    const adv = settings.payroll as { advanceMaxAmount?: unknown; advanceMaxPctOfGross?: unknown } | undefined
    setAdvMax(typeof adv?.advanceMaxAmount === 'number' ? String(adv.advanceMaxAmount) : '')
    setAdvPct(typeof adv?.advanceMaxPctOfGross === 'number' ? String(adv.advanceMaxPctOfGross) : '')
    const est = settings.estateAdvances as { maxAmount?: unknown } | undefined
    setEstMax(typeof est?.maxAmount === 'number' ? String(est.maxAmount) : '')
  }

  const windowValid = /^\d+$/.test(expenseWindow) && Number(expenseWindow) <= 31
  const hoursValid = Number(standardHours) > 0 && Number(standardHours) <= 24
  const minValid = (v: string) => v.trim() === '' || Number(v) > 0
  const payrollValid = hoursValid && minValid(minFactory) && minValid(minOffice)
  const allSecurityValid = SECURITY_FIELDS.every((f) => securityValid(f.key, security[f.key]))
  const amountValid = (v: string) => v.trim() !== '' && Number(v) >= 1 && Number(v) <= 10_000_000
  const advPctValid = /^\d+$/.test(advPct) && Number(advPct) >= 1 && Number(advPct) <= 100
  const limitsValid = amountValid(advMax) && advPctValid && amountValid(estMax)

  const saveMutation = useMutation({
    mutationFn: () =>
      adminService.updateSettings({
        notifications: enabled,
        defaultChannel: channel,
        security: Object.fromEntries(SECURITY_FIELDS.map((f) => [f.key, Number(security[f.key])])),
        expenses: { editWindowDays: Number(expenseWindow) },
        // merged into what's stored, so the advance caps already set are kept
        payroll: {
          ...((settings?.payroll as Record<string, unknown> | undefined) ?? {}),
          standardHoursPerDay: Number(standardHours),
          minimumDailyPay: {
            factory: minFactory.trim() ? Number(minFactory) : null,
            office: minOffice.trim() ? Number(minOffice) : null,
          },
          advanceMaxAmount: Number(advMax),
          advanceMaxPctOfGross: Number(advPct),
        },
        // only the issuing limit is edited here; the deduction cap and order are sent back as stored
        estateAdvances: {
          ...((settings?.estateAdvances as Record<string, unknown> | undefined) ?? {}),
          maxAmount: Number(estMax),
        },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'settings'] })
      toast('System settings saved')
    },
    onError: (err) =>
      toast(err instanceof ApiError ? err.message : 'Could not save settings', 'danger'),
  })

  return (
    <AdminGuard>
      <PageHeader
        title="System Settings"
        breadcrumb={[{ label: 'Home', to: '/dashboard' }, { label: 'Administration' }, { label: 'System Settings' }]}
        actions={
          <Button onClick={() => saveMutation.mutate()} loading={saveMutation.isPending} disabled={isPending || isError || !windowValid || !payrollValid || !allSecurityValid || !limitsValid}>
            Save Settings
          </Button>
        }
      />

      {isPending ? (
        <div className="flex items-center justify-center py-24">
          <Loader2 className="size-6 animate-spin text-text-muted" aria-hidden />
        </div>
      ) : isError ? (
        <ErrorState title="Couldn't load system settings" onRetry={() => void refetch()} />
      ) : (
        <div className="grid max-w-4xl gap-4 lg:grid-cols-2">
          <div className="flex flex-col gap-4">
            <Card>
              <CardHeader>
                <CardTitle>Notifications</CardTitle>
              </CardHeader>
              <ul className="flex flex-col divide-y divide-border">
                {NOTIFICATION_TYPES.map((n) => (
                  <li key={n.key} className="flex items-center justify-between gap-3 py-3">
                    <div>
                      <p className="text-sm font-medium text-text">{n.label}</p>
                      <p className="text-xs text-text-muted">{n.hint}</p>
                    </div>
                    <Toggle
                      checked={enabled[n.key] ?? true}
                      onChange={(v) => setEnabled((prev) => ({ ...prev, [n.key]: v }))}
                      label={enabled[n.key] ?? true ? 'On' : 'Off'}
                    />
                  </li>
                ))}
              </ul>
              <div className="mt-4 border-t border-border pt-4">
                <Select
                  label="Default delivery channel"
                  value={channel}
                  onChange={(e) => setChannel(e.target.value)}
                  options={[
                    { value: 'in-app', label: 'In-app only' },
                    { value: 'in-app-email', label: 'In-app + Email' },
                  ]}
                />
              </div>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Salary advances (employees)</CardTitle>
              </CardHeader>
              <div className="grid gap-4">
                <Input
                  label="Maximum amount (Rs.)"
                  type="number"
                  min="1"
                  max="10000000"
                  value={advMax}
                  onChange={(e) => setAdvMax(e.target.value)}
                  error={amountValid(advMax) ? undefined : 'Enter an amount from Rs. 1 to Rs. 10,000,000'}
                  hint="Placeholder — confirm with the factory."
                />
                <Input
                  label="Maximum % of last processed gross"
                  type="number"
                  min="1"
                  max="100"
                  step="1"
                  value={advPct}
                  onChange={(e) => setAdvPct(e.target.value)}
                  error={advPctValid ? undefined : 'Enter a whole number from 1 to 100'}
                  hint="Placeholder — confirm with the factory."
                />
                <p className="text-xs text-text-muted">
                  A request may be at most the lower of the two (just the amount when the employee has no processed payroll yet).
                  Only Active employees, one open advance at a time. Checked when the request is made and again at approval;
                  advances already approved are never re-checked.
                </p>
              </div>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Estate owner advances</CardTitle>
              </CardHeader>
              <div className="grid gap-4">
                <Input
                  label="Maximum amount (Rs.)"
                  type="number"
                  min="1"
                  max="10000000"
                  value={estMax}
                  onChange={(e) => setEstMax(e.target.value)}
                  error={amountValid(estMax) ? undefined : 'Enter an amount from Rs. 1 to Rs. 10,000,000'}
                  hint="Placeholder — confirm with the factory."
                />
                <p className="text-xs text-text-muted">
                  One open advance per estate. An installment that is high for the estate’s average settlement net is a warning
                  only. Advances already issued are never re-checked.
                </p>
              </div>
            </Card>
          </div>

          <div className="flex flex-col gap-4">
            <Card>
              <CardHeader>
                <CardTitle>Session & security</CardTitle>
              </CardHeader>
              <div className="grid gap-4">
                {SECURITY_FIELDS.map((f) => (
                  <Input
                    key={f.key}
                    label={f.label}
                    type="number"
                    min={f.min}
                    max={f.max}
                    step="1"
                    value={security[f.key]}
                    onChange={(e) => setSecurity((prev) => ({ ...prev, [f.key]: e.target.value }))}
                    error={securityValid(f.key, security[f.key]) ? undefined : `Enter a whole number from ${f.min} to ${f.max}`}
                    hint={f.hint}
                  />
                ))}
              </div>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Integrations</CardTitle>
              </CardHeader>
              <ul className="flex flex-col gap-3">
                <li className="flex items-center justify-between gap-3 rounded-[var(--radius-md)] border border-border p-3.5">
                  <span className="flex items-center gap-2.5">
                    <span className="flex size-8 items-center justify-center rounded-[var(--radius-sm)] bg-brand-soft text-primary">
                      <Cloud className="size-4" />
                    </span>
                    <span className="text-sm font-medium text-text">Cloudinary (photo storage)</span>
                  </span>
                  <StatusBadge tone="success">Connected</StatusBadge>
                </li>
                <li className="flex items-center justify-between gap-3 rounded-[var(--radius-md)] border border-border p-3.5">
                  <span className="flex items-center gap-2.5">
                    <span className="flex size-8 items-center justify-center rounded-[var(--radius-sm)] bg-brand-soft text-primary">
                      <MessageSquareText className="size-4" />
                    </span>
                    <span className="text-sm font-medium text-text">SMS / Email gateway</span>
                  </span>
                  <StatusBadge tone="warning">Not Connected</StatusBadge>
                </li>
              </ul>
              <p className="mt-3 text-xs text-text-muted">Status display only — integrations are configured outside the UI.</p>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Payroll rules</CardTitle>
              </CardHeader>
              <div className="grid gap-4">
                <Input
                  label="Standard hours per day"
                  type="number"
                  min="1"
                  max="24"
                  step="0.5"
                  value={standardHours}
                  onChange={(e) => setStandardHours(e.target.value)}
                  error={hoursValid ? undefined : 'Enter the hours in a standard working day'}
                  hint="A day’s pay = day rate × these hours. Used for the minimum-wage check on pay changes."
                />
                <div className="grid gap-4 sm:grid-cols-2">
                  <Input
                    label="Minimum daily pay, factory (Rs.)"
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="Not entered"
                    value={minFactory}
                    onChange={(e) => setMinFactory(e.target.value)}
                    error={minValid(minFactory) ? undefined : 'Enter an amount, or leave it blank'}
                  />
                  <Input
                    label="Minimum daily pay, office (Rs.)"
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="Not entered"
                    value={minOffice}
                    onChange={(e) => setMinOffice(e.target.value)}
                    error={minValid(minOffice) ? undefined : 'Enter an amount, or leave it blank'}
                  />
                </div>
                <p className="text-xs text-text-muted">
                  The statutory minimum (Wages Board for factory workers, Shop &amp; Office Act for office staff). Pay changes that
                  would go below it are blocked. Left blank, pay changes aren’t checked, and they say so.
                </p>
              </div>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Daily expense entries</CardTitle>
              </CardHeader>
              <Input
                label="Edit window (days)"
                type="number"
                min="0"
                max="31"
                value={expenseWindow}
                onChange={(e) => setExpenseWindow(e.target.value)}
                error={windowValid ? undefined : 'Enter a whole number of days, 0 to 31'}
                hint="How long the person who logged an expense may change it. After that only the Factory Manager can, with a reason. Every change is audited."
              />
            </Card>

          </div>
        </div>
      )}
    </AdminGuard>
  )
}
