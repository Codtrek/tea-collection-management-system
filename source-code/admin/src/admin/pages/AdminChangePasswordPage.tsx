import { useState, type FormEvent } from 'react'
import { Check, Copy, KeyRound, WandSparkles } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { AdminApiError } from '../services/api-client'
import * as authService from '../services/auth'
import { useAdminAuth } from '../context/AdminAuthContext'

const PASSWORD_GROUPS = [
  'ABCDEFGHJKLMNPQRSTUVWXYZ',
  'abcdefghijkmnopqrstuvwxyz',
  '23456789',
  '!@#$%^&*_-+=?',
]
const PASSWORD_ALPHABET = PASSWORD_GROUPS.join('')

function randomIndex(max: number, random: Uint32Array, offset: number): number {
  return random[offset] % max
}

function suggestStrongPassword(): string {
  const random = crypto.getRandomValues(new Uint32Array(32))
  const chars = PASSWORD_GROUPS.map((group, index) =>
    group.charAt(randomIndex(group.length, random, index)),
  )
  for (let index = 0; index < 12; index += 1) {
    chars.push(PASSWORD_ALPHABET.charAt(randomIndex(PASSWORD_ALPHABET.length, random, index + 4)))
  }
  for (let index = chars.length - 1; index > 0; index -= 1) {
    const swapIndex = randomIndex(index + 1, random, index + 16)
    const character = chars[index]
    chars[index] = chars[swapIndex]
    chars[swapIndex] = character
  }
  return chars.join('')
}

export default function AdminChangePasswordPage() {
  const { adminUser, mustChangePassword, completePasswordChange, logout } = useAdminAuth()
  const navigate = useNavigate()
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState<string>()
  const [copied, setCopied] = useState(false)
  const [saving, setSaving] = useState(false)

  const handleSuggest = () => {
    const suggested = suggestStrongPassword()
    setNewPassword(suggested)
    setConfirmPassword(suggested)
    setError(undefined)
    setCopied(false)
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(newPassword)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setError('Could not copy the password. Please copy it manually.')
    }
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setError(undefined)
    if (!currentPassword) {
      setError('Enter your current password.')
      return
    }
    if (newPassword.length < 12) {
      setError('The new password must be at least 12 characters.')
      return
    }
    if (new TextEncoder().encode(newPassword).length > 72) {
      setError('The new password must not exceed bcrypt’s 72-byte limit.')
      return
    }
    if (
      !/[a-z]/.test(newPassword) ||
      !/[A-Z]/.test(newPassword) ||
      !/[0-9]/.test(newPassword) ||
      !/[^A-Za-z0-9]/.test(newPassword)
    ) {
      setError('Include a lowercase letter, uppercase letter, number, and symbol.')
      return
    }
    if (newPassword !== confirmPassword) {
      setError('The new passwords do not match.')
      return
    }

    setSaving(true)
    try {
      const session = await authService.changePassword(currentPassword, newPassword)
      completePasswordChange(session.user)
      navigate('/', { replace: true })
    } catch (requestError) {
      setError(
        requestError instanceof AdminApiError
          ? requestError.message
          : 'Could not change your password. Please try again.',
      )
    } finally {
      setSaving(false)
    }
  }

  const handleLogout = async () => {
    try {
      await logout()
    } finally {
      navigate('/login', { replace: true })
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <div className="w-full max-w-[480px] rounded-[var(--radius-xl)] bg-surface p-8 shadow-[var(--shadow-2)]">
        <div className="mb-4 flex size-11 items-center justify-center rounded-full bg-brand-soft text-primary">
          <KeyRound className="size-5" aria-hidden />
        </div>
        <h1 className="text-2xl font-semibold tracking-tight text-text-heading">
          {mustChangePassword ? 'Set your password' : 'Change password'}
        </h1>
        <p className="mt-1 text-sm text-text-muted">
          {mustChangePassword
            ? `A password update is required${adminUser ? ` for ${adminUser.name}` : ''} before continuing.`
            : 'Choose a new password for your Super Admin account.'}
        </p>

        <form onSubmit={handleSubmit} noValidate className="mt-6 flex flex-col gap-4">
          <Input
            label="Current password"
            type="password"
            autoComplete="current-password"
            revealable
            autoFocus
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
          />
          <Input
            label="New password"
            type="password"
            autoComplete="new-password"
            revealable
            hint="At least 12 characters with uppercase, lowercase, a number, and a symbol."
            value={newPassword}
            onChange={(event) => {
              setNewPassword(event.target.value)
              setCopied(false)
            }}
          />
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={handleSuggest}>
              <WandSparkles className="size-4" aria-hidden />
              Suggest strong password
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!newPassword}
              onClick={handleCopy}
            >
              {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
          <Input
            label="Repeat new password"
            type="password"
            autoComplete="new-password"
            revealable
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
          />

          {error && (
            <p role="alert" className="rounded-[var(--radius-sm)] bg-danger-bg px-3 py-2 text-[13px] text-danger-fg">
              {error}
            </p>
          )}

          <Button type="submit" size="lg" loading={saving} className="w-full">
            Change password
          </Button>
          {!mustChangePassword && (
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="text-[13px] font-medium text-primary hover:underline"
            >
              Sign out instead
            </button>
          )}
        </form>
      </div>
    </div>
  )
}
