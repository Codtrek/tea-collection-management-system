import { useState, type FormEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { AlertCircle, ShieldCheck } from 'lucide-react'
import logoWhite from '@/assets/brand/fullLogoWhite.svg'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { useAdminAuth } from '../context/AdminAuthContext'
import { SUPER_ADMIN_CREDENTIALS } from '../data/superAdminCredentials'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export default function AdminLoginPage() {
  const { login } = useAdminAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const redirectTo =
    typeof location.state === 'object' &&
    location.state !== null &&
    'from' in location.state &&
    typeof location.state.from === 'string'
      ? location.state.from
      : '/'

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [emailError, setEmailError] = useState<string>()
  const [passwordError, setPasswordError] = useState<string>()
  const [authError, setAuthError] = useState<string>()
  const [loading, setLoading] = useState(false)

  const validate = (): boolean => {
    let valid = true
    const trimmedEmail = email.trim()

    if (!trimmedEmail) {
      setEmailError('Email address is required.')
      valid = false
    } else if (!EMAIL_PATTERN.test(trimmedEmail)) {
      setEmailError('Enter a valid email address.')
      valid = false
    } else {
      setEmailError(undefined)
    }

    if (!password) {
      setPasswordError('Password is required.')
      valid = false
    } else {
      setPasswordError(undefined)
    }

    return valid
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setAuthError(undefined)
    if (!validate()) return

    setLoading(true)
    try {
      const user = await login(email, password)
      if (!user) {
        setAuthError('Invalid email or password. Check your credentials and try again.')
        return
      }
      navigate(redirectTo, { replace: true })
    } finally {
      setLoading(false)
    }
  }


  return (
    <div className="focus-ring-invert relative flex min-h-screen items-center justify-center overflow-hidden p-4">
      <div className="absolute inset-0" style={{ background: 'var(--gradient-hero)' }} />
      <div className="absolute inset-0 bg-text-heading/55" />

      <div className="relative w-full max-w-[420px]">
        <div className="mb-6 flex flex-col items-center gap-3">
          <img src={logoWhite} alt="Harboost" className="h-12" />
          <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-soft px-3 py-1 text-xs font-medium text-primary shadow-[var(--shadow-1)]">
            <ShieldCheck className="size-3.5" aria-hidden />
            Super Admin Portal
          </span>
        </div>

        <div className="animate-fade-up rounded-[var(--radius-xl)] bg-surface p-8 shadow-[var(--shadow-4)]">
          <h1 className="text-2xl font-semibold tracking-tight text-text-heading">Sign in</h1>
          <p className="mt-1 text-sm text-text-muted">Access the platform factory registry and onboarding queue.</p>

          {authError && (
            <div
              role="alert"
              className="mt-5 flex items-start gap-2.5 rounded-[var(--radius-sm)] border border-danger/20 bg-danger-bg px-3.5 py-2.5 text-[13px] text-danger-fg"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>{authError}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate className="mt-6 flex flex-col gap-4">
            <Input
              id="admin-email"
              label="Email"
              uppercase={false}
              type="email"
              autoComplete="email"
              autoFocus
              placeholder="admin@harboost.lk"
              value={email}
              error={emailError}
              onChange={(e) => {
                setEmail(e.target.value)
                if (emailError) setEmailError(undefined)
                if (authError) setAuthError(undefined)
              }}
            />

            <Input
              id="admin-password"
              label="Password"
              uppercase={false}
              type="password"
              autoComplete="current-password"
              placeholder="Enter your password"
              revealable
              value={password}
              error={passwordError}
              onChange={(e) => {
                setPassword(e.target.value)
                if (passwordError) setPasswordError(undefined)
                if (authError) setAuthError(undefined)
              }}
            />

            <Button type="submit" variant="primary" size="lg" loading={loading} className="mt-1 w-full">
              Sign in
            </Button>
          </form>

          <div className="mt-6 rounded-[var(--radius-sm)] border border-border bg-surface-sunken p-3">
            <span className="text-xs font-medium text-text-muted">Demo accounts</span>
            <div className="mt-2 space-y-2">
              {SUPER_ADMIN_CREDENTIALS.map((account) => (
                <div key={account.id} className="flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-medium text-text">
                      {account.name}{' '}
                      <span className="font-mono text-[11px] text-text-muted">({account.role})</span>
                    </p>
                    <p className="truncate text-text-muted">
                      <span className="id text-text">{account.email}</span> ·{' '}
                      <span className="id text-text">{account.password}</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setEmail(account.email)
                      setPassword(account.password)
                      setEmailError(undefined)
                      setPasswordError(undefined)
                      setAuthError(undefined)
                    }}
                    className="shrink-0 font-medium text-primary hover:underline"
                  >
                    Fill
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        <p className="mt-4 text-center text-xs text-surface/75">Harboost Platform Administration · v1.0</p>
      </div>
    </div>
  )
}
