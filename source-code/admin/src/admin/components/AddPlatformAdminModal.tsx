import { useState, type FormEvent } from 'react'
import { Check, Copy, Mail, Send } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { AdminApiError } from '../services/api-client'
import { createPlatformAdmin } from '../services/platform-admins'

interface AddPlatformAdminModalProps {
  open: boolean
  onClose: () => void
  onCreated: () => void
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PHONE_PATTERN = /^0\d{9}$/
const NIC_PATTERN = /^(\d{9}[vVxX]|\d{12})$/

interface FormValues {
  name: string
  email: string
  phone: string
  nic: string
}

const INITIAL_VALUES: FormValues = { name: '', email: '', phone: '', nic: '' }
type FieldErrors = Partial<Record<keyof FormValues, string>>

export function AddPlatformAdminModal({ open, onClose, onCreated }: AddPlatformAdminModalProps) {
  const [values, setValues] = useState<FormValues>(INITIAL_VALUES)
  const [errors, setErrors] = useState<FieldErrors>({})
  const [requestError, setRequestError] = useState<string>()
  const [temporaryPassword, setTemporaryPassword] = useState<string>()
  const [copied, setCopied] = useState(false)
  const [saving, setSaving] = useState(false)

  const closeAndReset = () => {
    setValues(INITIAL_VALUES)
    setErrors({})
    setRequestError(undefined)
    setTemporaryPassword(undefined)
    setCopied(false)
    onClose()
  }

  const validate = (): boolean => {
    const next: FieldErrors = {}
    const name = values.name.trim()
    const email = values.email.trim()
    const phone = values.phone.replace(/\s/g, '')
    const nic = values.nic.trim()

    if (!name) next.name = 'Required'
    else if (name.length > 32) next.name = 'Maximum 32 characters'
    if (!email) next.email = 'Required'
    else if (!EMAIL_PATTERN.test(email)) next.email = 'Enter a valid email'
    else if (email.length > 120) next.email = 'Maximum 120 characters'
    if (!phone) next.phone = 'Required'
    else if (!PHONE_PATTERN.test(phone)) next.phone = 'Enter a 10-digit phone starting with 0'
    if (nic && (nic.length > 12 || !NIC_PATTERN.test(nic))) {
      next.nic = 'Enter an old (9 digits + V) or new (12 digits) NIC'
    }

    setErrors(next)
    return Object.keys(next).length === 0
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setRequestError(undefined)
    if (temporaryPassword) {
      closeAndReset()
      return
    }
    if (!validate()) return

    setSaving(true)
    try {
      const created = await createPlatformAdmin({
        name: values.name.trim(),
        email: values.email.trim().toLowerCase(),
        phone: values.phone.replace(/\s/g, ''),
        nic: values.nic.trim() || null,
      })
      setTemporaryPassword(created.temporaryPassword)
      onCreated()
    } catch (error) {
      setRequestError(
        error instanceof AdminApiError
          ? error.message
          : 'Could not create the Platform Admin. Please try again.',
      )
    } finally {
      setSaving(false)
    }
  }

  const handleCopy = async () => {
    if (!temporaryPassword) return
    try {
      await navigator.clipboard.writeText(temporaryPassword)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setRequestError('Could not copy the password. Please copy it manually.')
    }
  }

  return (
    <Modal
      open={open}
      onClose={closeAndReset}
      size="md"
      title={temporaryPassword ? 'Platform Admin created' : 'Add Platform Admin'}
      footer={
        temporaryPassword ? (
          <Button type="button" variant="primary" onClick={closeAndReset}>
            Done
          </Button>
        ) : (
          <>
            <Button type="button" variant="secondary" onClick={closeAndReset}>
              Cancel
            </Button>
            <Button type="submit" form="add-platform-admin-form" variant="primary" loading={saving}>
              <Send className="size-4" aria-hidden />
              Create Platform Admin
            </Button>
          </>
        )
      }
    >
      {temporaryPassword ? (
        <div className="flex flex-col gap-4">
          <div className="rounded-[var(--radius-md)] border border-warning/30 bg-warning-bg p-4 text-sm text-warning-fg">
            Copy and deliver this temporary password securely. It is shown only once and must be
            changed at first sign-in.
          </div>
          <div className="flex items-start gap-2">
            <Input
              label="One-time temporary password"
              type="text"
              readOnly
              value={temporaryPassword}
              className="font-mono tracking-wide"
            />
            <Button
              type="button"
              variant="secondary"
              className="mt-5"
              onClick={handleCopy}
            >
              {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
          {requestError && (
            <p role="alert" className="rounded-[var(--radius-sm)] bg-danger-bg px-3 py-2 text-[13px] text-danger-fg">
              {requestError}
            </p>
          )}
        </div>
      ) : (
        <form id="add-platform-admin-form" onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
          <Input
            label="Full name"
            maxLength={32}
            placeholder="e.g. Nimal Perera"
            value={values.name}
            error={errors.name}
            onChange={(event) => setValues((value) => ({ ...value, name: event.target.value }))}
          />
          <Input
            label="Email"
            type="email"
            maxLength={120}
            placeholder="name@harboost.lk"
            value={values.email}
            error={errors.email}
            onChange={(event) => setValues((value) => ({ ...value, email: event.target.value }))}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Phone"
              inputMode="tel"
              maxLength={15}
              placeholder="077 000 0000"
              className="font-mono"
              value={values.phone}
              error={errors.phone}
              onChange={(event) => setValues((value) => ({ ...value, phone: event.target.value }))}
            />
            <Input
              label="NIC (optional)"
              maxLength={12}
              placeholder="199012345678"
              className="font-mono"
              value={values.nic}
              error={errors.nic}
              onChange={(event) => setValues((value) => ({ ...value, nic: event.target.value }))}
            />
          </div>
          <div className="rounded-[var(--radius-sm)] border border-border bg-surface-sunken px-3 py-2">
            <p className="text-xs font-medium text-text-muted">Role</p>
            <p className="mt-0.5 text-sm font-medium text-text">Platform Admin</p>
          </div>
          <p className="flex items-start gap-2 text-xs text-text-muted">
            <Mail className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden />
            <span>
              The backend generates a temporary password. It will be shown once after the account
              is created.
            </span>
          </p>
          {requestError && (
            <p role="alert" className="rounded-[var(--radius-sm)] bg-danger-bg px-3 py-2 text-[13px] text-danger-fg">
              {requestError}
            </p>
          )}
        </form>
      )}
    </Modal>
  )
}
