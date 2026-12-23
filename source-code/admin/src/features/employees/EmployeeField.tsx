import type { ReactNode } from 'react'
import { formatOptionalDate } from '@/lib/format'

/** What an empty detail field shows: muted, so it never reads like real data. */
export function NotRecorded() {
  return <span className="text-text-muted">Not recorded</span>
}

const isEmpty = (value: ReactNode) =>
  value === null || value === undefined || value === false || (typeof value === 'string' && value.trim() === '')

/** One label/value pair on the employee detail tabs; an empty value shows "Not recorded". */
export function Field({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs uppercase tracking-wide text-text-muted">{label}</dt>
      <dd className="text-sm text-text">{isEmpty(value) ? <NotRecorded /> : value}</dd>
    </div>
  )
}

/** A calendar date, or "Not recorded" when the API sent none (or one that isn't a date). */
export function OptionalDate({ value }: { value: string | null | undefined }) {
  const text = formatOptionalDate(value)
  return text === null ? <NotRecorded /> : <>{text}</>
}
