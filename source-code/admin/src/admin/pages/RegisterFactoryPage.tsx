import { useState, type ComponentProps, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeft, Check, Copy, KeyRound, Mail, RefreshCw, Send } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { MultiStepWizard, type WizardStep } from '@/components/patterns/MultiStepWizard'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input } from '@/components/ui/Input'
import { Select } from '@/components/ui/Select'
import { useToast } from '@/components/ui/Toast'
import { cn } from '@/lib/cn'
import { useAdminStore } from '../data/AdminStore'
import { DISTRICTS, type FactoryProfile } from '../data/types'

const STEPS: WizardStep[] = [
  { id: 'factory', label: 'Factory Details' },
  { id: 'admin', label: 'Factory Administrator' },
  { id: 'review', label: 'Review & Credentials' },
]

const ELEVATIONS: FactoryProfile['elevation'][] = ['Low grown', 'Mid grown', 'High grown']
const DISTRICT_OPTIONS = DISTRICTS.map((d) => ({ value: d, label: d }))
const ELEVATION_OPTIONS = ELEVATIONS.map((e) => ({ value: e, label: e }))

const EMPTY = {
  name: '',
  businessRegNo: '',
  teaBoardRegNo: '',
  district: '',
  address: '',
  phone: '',
  email: '',
  elevation: '',
  estimatedSuppliers: '',
  adminName: '',
  adminDesignation: '',
  adminNic: '',
  adminEmail: '',
  adminPhone: '',
}
type FormState = typeof EMPTY
type Field = keyof FormState
type FormErrors = Partial<Record<Field, string>>

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PHONE = /^0\d{9}$/
const NIC = /^(\d{9}[vVxX]|\d{12})$/

const PASSWORD_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'

function generateTemporaryPassword(): string {
  const bytes = new Uint8Array(6)
  crypto.getRandomValues(bytes)
  const middle = Array.from(bytes, (b) => PASSWORD_CHARS[b % PASSWORD_CHARS.length]).join('')
  return `Hb#${middle}26`
}

function validateStep1(v: FormState): FormErrors {
  const e: FormErrors = {}
  const required: Field[] = ['name', 'businessRegNo', 'teaBoardRegNo', 'district', 'elevation', 'address', 'phone']
  for (const f of required) if (!v[f].trim()) e[f] = 'Required'
  if (v.phone && !PHONE.test(v.phone.replace(/\s/g, ''))) e.phone = '10 digits, starting with 0'
  if (v.email && !EMAIL.test(v.email.trim())) e.email = 'Enter a valid email'
  if (v.estimatedSuppliers && !(Number(v.estimatedSuppliers) >= 0)) e.estimatedSuppliers = 'Enter a number'
  return e
}

function validateStep2(v: FormState): FormErrors {
  const e: FormErrors = {}
  const required: Field[] = ['adminName', 'adminNic', 'adminPhone', 'adminEmail']
  for (const f of required) if (!v[f].trim()) e[f] = 'Required'
  if (v.adminNic && !NIC.test(v.adminNic.trim())) e.adminNic = 'Old (9 digits + V) or new (12 digits) NIC'
  if (v.adminPhone && !PHONE.test(v.adminPhone.replace(/\s/g, ''))) e.adminPhone = '10 digits, starting with 0'
  if (v.adminEmail && !EMAIL.test(v.adminEmail.trim())) e.adminEmail = 'Enter a valid email'
  return e
}

function toFactoryProfile(v: FormState): FactoryProfile {
  return {
    name: v.name.trim(),
    businessRegNo: v.businessRegNo.trim(),
    teaBoardRegNo: v.teaBoardRegNo.trim(),
    district: v.district,
    address: v.address.trim(),
    phone: v.phone.trim(),
    email: v.email.trim(),
    elevation: v.elevation as FactoryProfile['elevation'],
    estimatedSuppliers: Number(v.estimatedSuppliers) || 0,
  }
}

export default function RegisterFactoryPage() {
  const navigate = useNavigate()
  const { toast } = useToast()
  const { draftFactory, saveDraftFactory, clearDraftFactory, registerFactory } = useAdminStore()

  const [step, setStep] = useState(0)
  const [values, setValues] = useState<FormState>(() =>
    draftFactory
      ? {
          ...EMPTY,
          name: draftFactory.name,
          businessRegNo: draftFactory.businessRegNo,
          teaBoardRegNo: draftFactory.teaBoardRegNo,
          district: draftFactory.district,
          address: draftFactory.address,
          phone: draftFactory.phone,
          email: draftFactory.email,
          elevation: draftFactory.elevation,
          estimatedSuppliers: draftFactory.estimatedSuppliers ? String(draftFactory.estimatedSuppliers) : '',
        }
      : EMPTY,
  )
  const [stepAttempted, setStepAttempted] = useState<[boolean, boolean, boolean]>([false, false, false])
  const [tempPassword, setTempPassword] = useState(() => generateTemporaryPassword())
  const [tempPasswordError, setTempPasswordError] = useState<string>()
  const [copied, setCopied] = useState(false)

  const errors: FormErrors =
    step === 0 && stepAttempted[0]
      ? validateStep1(values)
      : step === 1 && stepAttempted[1]
        ? validateStep2(values)
        : {}

  const set = (field: Field) => (value: string) => setValues((v) => ({ ...v, [field]: value }))
  const input = (field: Field, label: string, props: Partial<ComponentProps<typeof Input>> = {}) => (
    <Input
      id={field}
      label={label}
      value={values[field]}
      onChange={(e) => set(field)(e.target.value)}
      error={errors[field]}
      {...props}
    />
  )

  const handleContinue = () => {
    if (step === 0) {
      setStepAttempted((prev) => [true, prev[1], prev[2]])
      if (Object.keys(validateStep1(values)).length > 0) return
      saveDraftFactory(toFactoryProfile(values))
      setStep(1)
      return
    }

    if (step === 1) {
      setStepAttempted((prev) => [prev[0], true, prev[2]])
      if (Object.keys(validateStep2(values)).length > 0) return
      setStep(2)
    }
  }

  const handleCancel = () => {
    clearDraftFactory()
    navigate('/factories')
  }

  const handleRegenerate = () => {
    setTempPassword(generateTemporaryPassword())
    setTempPasswordError(undefined)
    setCopied(false)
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
    if (step < 2) {
      handleContinue()
      return
    }

    if (!tempPassword.trim()) {
      setTempPasswordError('Temporary password is required.')
      return
    }

    const profile = toFactoryProfile(values)
    const admin = {
      fullName: values.adminName.trim(),
      designation: values.adminDesignation.trim(),
      nic: values.adminNic.trim(),
      email: values.adminEmail.trim(),
      phone: values.adminPhone.trim(),
    }

    const factory = registerFactory(profile, admin, tempPassword.trim())
    toast(`${profile.name} is live — credentials emailed to ${admin.email}`)
    navigate(`/factories/${factory.id}?new=1`)
  }

  const errorCount = Object.keys(errors).length

  return (
    <>
      <Link to="/factories" className="mb-4 inline-flex items-center gap-1 text-sm text-text-muted hover:text-text">
        <ArrowLeft className="size-4" /> Factories
      </Link>
      <PageHeader
        title="Register a factory"
        description="Onboard a factory directly. Complete factory details, assign a factory administrator, and dispatch login credentials."
      />

      <MultiStepWizard steps={STEPS} current={step} onStepClick={setStep}>
        <Card className="rounded-[var(--radius-xl)]">
          <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-6">
            {step === 0 && (
              <div>
                <div className="mb-5">
                  <h2 className="text-base font-semibold text-text-heading">Factory Details</h2>
                  <p className="mt-0.5 text-[13px] text-text-muted">
                    Enter the factory&apos;s registration identifiers, location, and primary contact information.
                  </p>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    {input('name', 'Factory name', { placeholder: 'e.g. Kalawana Tea Producers' })}
                  </div>
                  {input('businessRegNo', 'Business registration no.', {
                    placeholder: 'PV 00000000',
                    className: 'font-mono',
                  })}
                  {input('teaBoardRegNo', 'Tea Board registration no.', {
                    placeholder: 'TB/LG/0000',
                    className: 'font-mono',
                  })}
                  <Select
                    id="district"
                    label="District"
                    value={values.district}
                    onChange={(e) => set('district')(e.target.value)}
                    options={DISTRICT_OPTIONS}
                    placeholder="Select district"
                    error={errors.district}
                  />
                  <Select
                    id="elevation"
                    label="Elevation"
                    value={values.elevation}
                    onChange={(e) => set('elevation')(e.target.value)}
                    options={ELEVATION_OPTIONS}
                    placeholder="Select elevation"
                    error={errors.elevation}
                  />
                  <div className="sm:col-span-2">{input('address', 'Address')}</div>
                  {input('phone', 'Factory phone', {
                    inputMode: 'tel',
                    placeholder: '045 222 0000',
                    className: 'font-mono',
                  })}
                  {input('email', 'Factory email', { type: 'email', hint: 'Optional' })}
                  {input('estimatedSuppliers', 'Estimated suppliers', {
                    inputMode: 'numeric',
                    hint: 'Optional — roughly how many estate owners supply leaf',
                  })}
                </div>
              </div>
            )}

            {step === 1 && (
              <div>
                <div className="mb-5">
                  <h2 className="text-base font-semibold text-text-heading">Factory Administrator</h2>
                  <p className="mt-0.5 text-[13px] text-text-muted">
                    Assign the primary administrator account for this factory. They will receive temporary login credentials.
                  </p>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  {input('adminName', 'Full name', {
                    maxLength: 32,
                    placeholder: 'e.g. Nimal Perera',
                  })}
                  {input('adminDesignation', 'Designation', {
                    placeholder: 'e.g. Factory Manager',
                    hint: 'Optional',
                  })}
                  {input('adminNic', 'NIC', {
                    maxLength: 12,
                    placeholder: '199012345678',
                    className: 'font-mono',
                  })}
                  {input('adminPhone', 'Mobile number', {
                    maxLength: 15,
                    inputMode: 'tel',
                    placeholder: '077 000 0000',
                    hint: 'Primary login phone',
                    className: 'font-mono',
                  })}
                  <div className="sm:col-span-2">
                    {input('adminEmail', 'Email address', {
                      maxLength: 120,
                      type: 'email',
                      placeholder: 'admin@factory.lk',
                      hint: 'Destination for the temporary password',
                    })}
                  </div>
                </div>
              </div>
            )}

            {step === 2 && (
              <div className="flex flex-col gap-5">
                <div>
                  <h2 className="text-base font-semibold text-text-heading">Review & Credentials</h2>
                  <p className="mt-0.5 text-[13px] text-text-muted">
                    Verify factory details and provision the initial administrator password before sending credentials.
                  </p>
                </div>

                <ReviewSection
                  title="Factory Summary"
                  rows={[
                    { label: 'Factory Name', value: values.name.trim() },
                    { label: 'BR No.', value: values.businessRegNo.trim(), mono: true },
                    { label: 'Tea Board No.', value: values.teaBoardRegNo.trim(), mono: true },
                    { label: 'District', value: values.district },
                    { label: 'Elevation', value: values.elevation },
                    { label: 'Address', value: values.address.trim() },
                    { label: 'Phone', value: values.phone.trim(), mono: true },
                  ]}
                />

                <ReviewSection
                  title="Factory Administrator Credentials"
                  rows={[
                    { label: 'Full Name', value: values.adminName.trim() },
                    { label: 'Role', value: 'FACTORY_ADMIN', mono: true },
                    { label: 'NIC', value: values.adminNic.trim(), mono: true },
                    { label: 'Login Phone', value: values.adminPhone.trim(), mono: true },
                    { label: 'Email', value: values.adminEmail.trim() },
                    {
                      label: 'First Login Policy',
                      value: (
                        <span className="inline-flex items-center rounded-[var(--radius-xs)] bg-brand-soft px-2 py-0.5 font-mono text-xs font-medium text-primary">
                          must_change_password: true
                        </span>
                      ),
                    },
                  ]}
                />

                <div className="rounded-[var(--radius-md)] border border-border bg-surface-sunken p-4">
                  <div className="mb-3 flex items-center gap-2">
                    <KeyRound className="size-4 text-primary" aria-hidden />
                    <h3 className="text-sm font-semibold text-text-heading">Temporary Password</h3>
                  </div>

                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
                    <div className="flex-1">
                      <Input
                        id="temporary-password"
                        aria-label="Temporary password"
                        value={tempPassword}
                        error={tempPasswordError}
                        className="font-mono tracking-wide"
                        onChange={(e) => {
                          setTempPassword(e.target.value)
                          if (tempPasswordError) setTempPasswordError(undefined)
                        }}
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        size="md"
                        iconOnly
                        aria-label="Regenerate temporary password"
                        onClick={handleRegenerate}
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
                  </div>

                  <p className="mt-3 flex items-start gap-2 text-xs text-text-muted">
                    <Mail className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden />
                    <span>
                      This temporary password will be emailed to{' '}
                      <strong className="font-medium text-text">{values.adminEmail.trim()}</strong> and the administrator
                      will be required to change it on first login.
                    </span>
                  </p>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
              {step === 0 ? (
                <Button type="button" variant="secondary" onClick={handleCancel}>
                  Cancel
                </Button>
              ) : (
                <Button type="button" variant="secondary" onClick={() => setStep((s) => Math.max(0, s - 1))}>
                  Back
                </Button>
              )}

              <div className="flex items-center gap-3">
                {errorCount > 0 && (
                  <p role="alert" className="text-sm text-danger-fg">
                    Fix {errorCount} {errorCount === 1 ? 'field' : 'fields'} to continue.
                  </p>
                )}
                {step < 2 ? (
                  <Button type="button" variant="primary" onClick={handleContinue}>
                    Continue
                  </Button>
                ) : (
                  <Button type="submit" variant="primary">
                    <Send className="size-4" aria-hidden />
                    Create Factory &amp; Send Credentials
                  </Button>
                )}
              </div>
            </div>
          </form>
        </Card>
      </MultiStepWizard>
    </>
  )
}

function ReviewSection({
  title,
  rows,
}: {
  title: string
  rows: Array<{ label: string; value: ReactNode; mono?: boolean }>
}) {
  return (
    <div className="rounded-[var(--radius-md)] border border-border p-4">
      <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-text-muted">{title}</p>
      <dl className="grid gap-x-6 gap-y-2.5 sm:grid-cols-2">
        {rows.map(({ label, value, mono }) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-text-muted">{label}</dt>
            <dd className={cn('mt-0.5 break-words text-sm font-medium text-text', mono && 'font-mono tabular')}>
              {value || '—'}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
