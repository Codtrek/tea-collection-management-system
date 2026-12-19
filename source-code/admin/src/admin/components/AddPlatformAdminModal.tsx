import { useState, type FormEvent } from 'react'
import { Check, Copy, KeyRound, Mail, RefreshCw, Send } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import { useAdminStore } from '../data/AdminStore'

interface AddPlatformAdminModalProps {
  open: boolean
  onClose: () => void
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PHONE_PATTERN = /^0\d{9}$/
const NIC_PATTERN = /^(\d{9}[vVxX]|\d{12})$/
const PASSWORD_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'

function generateTemporaryPassword(): string {
  const bytes = new Uint8Array(6)
  crypto.getRandomValues(bytes)
  const middle = Array.from(bytes, (b) => PASSWORD_CHARS[b % PASSWORD_CHARS.length]).join('')
  return `Hb#${middle}26`
}

interface FormValues {
  name: string
  email: string
  phone: string
  nic: string
  role: 'PLATFORM_ADMIN'
}

const INITIAL_VALUES: FormValues = {
  name: '',
  email: '',
  phone: '',
  nic: '',
  role: 'PLATFORM_ADMIN',
}

type FormErrors = Partial<Record<'name' | 'email' | 'phone' | 'nic', string>>

export function AddPlatformAdminModal({ open, onClose }: AddPlatformAdminModalProps) {
  const { platformAdmins, createPlatformAdmin } = useAdminStore()
  const { toast } = useToast()

  const [step, setStep] = useState<1 | 2>(1)
  const [values, setValues] = useState<FormValues>(INITIAL_VALUES)
  const [errors, setErrors] = useState<FormErrors>({})
  const [tempPassword, setTempPassword] = useState(() => generateTemporaryPassword())
  const [tempPasswordError, setTempPasswordError] = useState<string>()
  const [copied, setCopied] = useState(false)

  const resetAndClose = () => {
    setStep(1)
    setValues(INITIAL_VALUES)
    setErrors({})
    setTempPassword(generateTemporaryPassword())
    setTempPasswordError(undefined)
    setCopied(false)
    onClose()
  }

  const validateStep1 = (): boolean => {
    const next: FormErrors = {}
    const trimmedEmail = values.email.trim().toLowerCase()

    if (!values.name.trim()) next.name = 'Required'
    if (!trimmedEmail) {
      next.email = 'Required'
    } else if (!EMAIL_PATTERN.test(trimmedEmail)) {
      next.email = 'Enter a valid email'
    } else if (platformAdmins.some((a) => a.email.toLowerCase() === trimmedEmail)) {
      next.email = 'An administrator with this email already exists'
    }

    if (!values.phone.trim()) {
      next.phone = 'Required'
    } else if (!PHONE_PATTERN.test(values.phone.replace(/\s/g, ''))) {
      next.phone = '10 digits, starting with 0'
    }

    if (!values.nic.trim()) {
      next.nic = 'Required'
    } else if (!NIC_PATTERN.test(values.nic.trim())) {
      next.nic = 'Old (9 digits + V) or new (12 digits) NIC'
    }

    setErrors(next)
    return Object.keys(next).length === 0
  }

  const handleContinue = () => {
    if (!validateStep1()) return
    setStep(2)
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(tempPassword)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      toast('Could not copy to clipboard', 'warning')
    }
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (step === 1) {
      handleContinue()
      return
    }
    if (!tempPassword.trim()) {
      setTempPasswordError('Temporary password is required')
      return
    }

    const created = createPlatformAdmin({
      name: values.name,
      email: values.email,
      phone: values.phone,
      nic: values.nic,
      role: values.role,
      temporaryPassword: tempPassword.trim(),
    })

    toast(`${created.name} added — credentials sent to ${created.email}`)
    resetAndClose()
  }

  return (
    <Modal
      open={open}
      onClose={resetAndClose}
      size="md"
      title={step === 1 ? 'Add platform admin · Account details' : 'Add platform admin · Credentials'}
      footer={
        step === 1 ? (
          <>
            <Button type="button" variant="secondary" onClick={resetAndClose}>
              Cancel
            </Button>
            <Button type="button" variant="primary" onClick={handleContinue}>
              Continue
            </Button>
          </>
        ) : (
          <>
            <Button type="button" variant="secondary" onClick={() => setStep(1)}>
              Back
            </Button>
            <Button type="submit" form="add-platform-admin-form" variant="primary">
              <Send className="size-4" aria-hidden />
              Create &amp; Send Credentials
            </Button>
          </>
        )
      }
    >
      <form id="add-platform-admin-form" onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        {step === 1 ? (
          <>
            <Input
              id="admin-create-name"
              label="Full name"
              maxLength={32}
              placeholder="e.g. Nimal Perera"
              value={values.name}
              error={errors.name}
              onChange={(e) => {
                setValues((v) => ({ ...v, name: e.target.value }))
                if (errors.name) setErrors((er) => ({ ...er, name: undefined }))
              }}
            />
            <Input
              id="admin-create-email"
              label="Email"
              type="email"
              maxLength={120}
              placeholder="name@harboost.lk"
              value={values.email}
              error={errors.email}
              onChange={(e) => {
                setValues((v) => ({ ...v, email: e.target.value }))
                if (errors.email) setErrors((er) => ({ ...er, email: undefined }))
              }}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                id="admin-create-phone"
                label="Phone"
                inputMode="tel"
                maxLength={15}
                placeholder="077 000 0000"
                className="font-mono"
                value={values.phone}
                error={errors.phone}
                onChange={(e) => {
                  setValues((v) => ({ ...v, phone: e.target.value }))
                  if (errors.phone) setErrors((er) => ({ ...er, phone: undefined }))
                }}
              />
              <Input
                id="admin-create-nic"
                label="NIC"
                maxLength={12}
                placeholder="199012345678"
                className="font-mono"
                value={values.nic}
                error={errors.nic}
                onChange={(e) => {
                  setValues((v) => ({ ...v, nic: e.target.value }))
                  if (errors.nic) setErrors((er) => ({ ...er, nic: undefined }))
                }}
              />
            </div>
            <div className="rounded-[var(--radius-sm)] border border-border bg-surface-sunken px-3 py-2">
              <p className="text-xs font-medium text-text-muted">Role</p>
              <p className="mt-0.5 text-sm font-medium text-text">Platform Admin</p>
            </div>
          </>
        ) : (
          <>
            <div className="rounded-[var(--radius-md)] border border-border p-4">
              <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-text-muted">
                Credential Summary
              </p>
              <dl className="grid gap-x-6 gap-y-2.5 sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-text-muted">Full Name</dt>
                  <dd className="mt-0.5 text-sm font-medium text-text">{values.name.trim()}</dd>
                </div>
                <div>
                  <dt className="text-xs text-text-muted">Role</dt>
                  <dd className="mt-0.5 font-mono text-sm font-medium text-text">{values.role}</dd>
                </div>
                <div>
                  <dt className="text-xs text-text-muted">Email</dt>
                  <dd className="mt-0.5 break-all text-sm font-medium text-text">{values.email.trim().toLowerCase()}</dd>
                </div>
                <div>
                  <dt className="text-xs text-text-muted">Phone</dt>
                  <dd className="mt-0.5 font-mono text-sm font-medium text-text">{values.phone.trim()}</dd>
                </div>
                <div>
                  <dt className="text-xs text-text-muted">NIC</dt>
                  <dd className="mt-0.5 font-mono text-sm font-medium text-text">{values.nic.trim()}</dd>
                </div>
                <div>
                  <dt className="text-xs text-text-muted">First Login Policy</dt>
                  <dd className="mt-0.5">
                    <span className="inline-flex items-center rounded-[var(--radius-xs)] bg-brand-soft px-2 py-0.5 font-mono text-xs font-medium text-primary">
                      must_change_password: true
                    </span>
                  </dd>
                </div>
              </dl>
            </div>

            <div className="rounded-[var(--radius-md)] border border-border bg-surface-sunken p-4">
              <div className="mb-3 flex items-center gap-2">
                <KeyRound className="size-4 text-primary" aria-hidden />
                <h3 className="text-sm font-semibold text-text-heading">Temporary Password</h3>
              </div>

              <div className="flex items-start gap-2">
                <div className="flex-1">
                  <Input
                    id="admin-temp-password"
                    aria-label="Temporary password"
                    className="font-mono tracking-wide"
                    value={tempPassword}
                    error={tempPasswordError}
                    onChange={(e) => {
                      setTempPassword(e.target.value)
                      if (tempPasswordError) setTempPasswordError(undefined)
                    }}
                  />
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  iconOnly
                  aria-label="Regenerate temporary password"
                  onClick={() => {
                    setTempPassword(generateTemporaryPassword())
                    setTempPasswordError(undefined)
                    setCopied(false)
                  }}
                >
                  <RefreshCw className="size-4" />
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  iconOnly
                  aria-label={copied ? 'Copied temporary password' : 'Copy temporary password'}
                  onClick={handleCopy}
                >
                  {copied ? <Check className="size-4 text-primary" /> : <Copy className="size-4" />}
                </Button>
              </div>

              <p className="mt-3 flex items-start gap-2 text-xs text-text-muted">
                <Mail className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden />
                <span>
                  Temporary credentials will be emailed to{' '}
                  <strong className="font-medium text-text">{values.email.trim().toLowerCase()}</strong> and must be
                  changed on first sign-in.
                </span>
              </p>
            </div>
          </>
        )}
      </form>
    </Modal>
  )
}
