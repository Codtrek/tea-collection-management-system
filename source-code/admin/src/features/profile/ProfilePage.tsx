import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { LogOut } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card, CardHeader, CardTitle } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { StatusBadge, type BadgeTone } from '@/components/ui/StatusBadge'
import { useAuth } from '@/context/AuthContext'
import { ApiError } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { PASSWORD_RULE_TEXT, passwordRuleError } from '@/lib/password-rule'
import * as authService from '@/services/auth'
import type { ModuleKey, PermissionLevel, Role } from '@/types'
import { LEVEL_LABELS, labelOf } from '@/features/admin/permission-catalog'

const roleTone: Record<Role, BadgeTone> = {
  Administrator: 'gradeNormal',
  Officer: 'assigned',
  Manager: 'approved',
}

const errorText = (err: unknown) =>
  err instanceof ApiError ? err.message : 'Something went wrong. Please try again.'

/*
  Profile (Users-Roles-Addendum §5). Everything shown comes from the server (GET /auth/me,
  GET /auth/session). Name, phone, NIC, role and factory are an Administrator's to change; the
  user can edit only their contact email (PATCH /auth/me) and their password
  (POST /auth/change-password, which signs out every other session and keeps this one).
*/
export function ProfilePage() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()

  const me = useQuery({ queryKey: ['auth', 'me'], queryFn: authService.me })
  const session = useQuery({ queryKey: ['auth', 'session'], queryFn: authService.session })

  if (!user) return null
  const profile = me.data
  const perms: Partial<Record<ModuleKey, PermissionLevel>> = profile?.permissions ?? user.permissions ?? {}

  return (
    <div>
      <PageHeader title="Profile & Settings" breadcrumb={[{ label: 'Home', to: '/dashboard' }, { label: 'Profile' }]} />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          <Card>
            <CardHeader><CardTitle>Your details</CardTitle></CardHeader>
            {me.isPending ? (
              <p className="text-sm text-text-muted">Loading…</p>
            ) : me.isError || !profile ? (
              <p role="alert" className="text-sm text-danger-fg">{errorText(me.error)}</p>
            ) : (
              <>
                <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
                  <Detail label="Full name" value={profile.name} />
                  <Detail label="Phone (sign-in)" value={profile.phone} />
                  <Detail label="NIC" value={profile.nic} />
                  <Detail label="Factory" value={profile.factory} />
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-wide text-text-muted">Role</dt>
                    <dd className="mt-1"><StatusBadge tone={roleTone[profile.role]}>{profile.role}</StatusBadge></dd>
                  </div>
                </dl>
                <p className="mt-4 text-[13px] text-text-muted">Ask an administrator to change these.</p>
              </>
            )}
          </Card>

          {profile && <EmailCard current={profile.email ?? null} />}

          <PasswordCard />
        </div>

        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader><CardTitle>Your Permissions</CardTitle></CardHeader>
            <p className="mb-3 text-[13px] text-text-muted">
              Set for your role by an Administrator.
            </p>
            {Object.keys(perms).length === 0 ? (
              <p className="text-sm text-text-muted">No permissions are recorded for your role.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {(Object.keys(perms) as ModuleKey[]).map((m) => (
                  <li key={m} className="flex items-center justify-between text-sm">
                    <span className="text-text">{labelOf(m)}</span>
                    <span className="text-xs text-text-muted">{LEVEL_LABELS[perms[m] ?? 'none']}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader><CardTitle>Session</CardTitle></CardHeader>
            <p className="text-[13px] text-text-muted">
              {session.data
                ? `Last activity: ${formatDateTime(session.data.lastActiveAt)}`
                : session.isError
                  ? 'Last activity unavailable.'
                  : 'Loading…'}
            </p>
            <Button
              variant="danger"
              className="mt-4 w-full"
              onClick={() => {
                logout()
                navigate('/login')
              }}
            >
              <LogOut className="size-4" /> Logout
            </Button>
          </Card>
        </div>
      </div>
    </div>
  )
}

function Detail({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-text-muted">{label}</dt>
      <dd className="mt-1 text-sm text-text-heading">{value || '—'}</dd>
    </div>
  )
}

/** The one field a user edits themselves. Blank removes it. Checked and audited on the server. */
// Mounted once the profile has loaded, so the field starts from the stored email.
function EmailCard({ current }: { current: string | null }) {
  const queryClient = useQueryClient()
  const [email, setEmail] = useState(current ?? '')
  const [saved, setSaved] = useState<string>()

  const save = useMutation({
    mutationFn: () => authService.updateOwnEmail(email.trim() || null),
    onSuccess: (fresh) => {
      queryClient.setQueryData(['auth', 'me'], fresh)
      setSaved(fresh.email ? 'Email saved.' : 'Email removed.')
    },
  })
  const unchanged = email.trim().toLowerCase() === (current ?? '')

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    setSaved(undefined)
    save.mutate()
  }

  return (
    <Card>
      <CardHeader><CardTitle>Contact email</CardTitle></CardHeader>
      <form onSubmit={onSubmit} noValidate>
        <Input
          label="Email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value)
            setSaved(undefined)
            save.reset()
          }}
          hint="Optional. Leave blank to remove it."
          error={save.isError ? errorText(save.error) : undefined}
        />
        {saved && <p role="status" className="mt-2 text-[13px] text-success-fg">{saved}</p>}
        <div className="mt-4 flex justify-end">
          <Button type="submit" loading={save.isPending} disabled={unchanged}>Save Changes</Button>
        </div>
      </form>
    </Card>
  )
}

/** Current, new, repeat. Every rule is checked again on the server, which also limits wrong tries. */
function PasswordCard() {
  const { setSession } = useAuth()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string>()
  const [done, setDone] = useState(false)
  const [saving, setSaving] = useState(false)

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setDone(false)
    if (!current) return setError('Enter your current password.')
    if (next !== confirm) return setError('The two new passwords don’t match.')
    const ruleError = passwordRuleError(next)
    if (ruleError) return setError(ruleError)
    if (next === current) return setError('Choose a new password different from the current one.')
    setError(undefined)
    setSaving(true)
    try {
      const res = await authService.changePassword(current, next, confirm)
      setSession(res.accessToken, { ...res.user, mustChangePassword: false })
      setCurrent('')
      setNext('')
      setConfirm('')
      setDone(true)
    } catch (err) {
      setError(errorText(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card>
      <CardHeader><CardTitle>Change Password</CardTitle></CardHeader>
      <form onSubmit={onSubmit} noValidate>
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Current password"
            type="password"
            revealable
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
          <div className="hidden sm:block" />
          <Input
            label="New password"
            type="password"
            revealable
            autoComplete="new-password"
            hint={PASSWORD_RULE_TEXT}
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
          <Input
            label="Repeat new password"
            type="password"
            revealable
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
        </div>
        {error && (
          <p role="alert" className="mt-3 text-[13px] text-danger-fg">
            {error}
          </p>
        )}
        {done && (
          <p role="status" className="mt-3 text-[13px] text-success-fg">
            Password changed. You were signed out on every other device.
          </p>
        )}
        <div className="mt-4 flex justify-end">
          <Button type="submit" variant="secondary" loading={saving}>Change Password</Button>
        </div>
      </form>
    </Card>
  )
}
