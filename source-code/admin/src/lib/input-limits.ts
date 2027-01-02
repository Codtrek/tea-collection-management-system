import { useQuery } from '@tanstack/react-query'
import { apiFetch } from './api'

/**
 * The input limits, as the server keeps them (backend `common/input-limits.ts`, served by
 * `GET /settings/input-limits`). The portal never keeps its own copy of these numbers: until they
 * load, a form just leaves the limit to the server, which checks every value anyway.
 */
export interface InputLimits {
  weightKg: number
  stockKg: number
  ratePerKg: number
  chargeRs: number
  expenseRs: number
  advanceRs: number
  minMoneyRs: number
  payChangePct: number
  notesChars: number
  earliestDate: string
  /** this factory's advance limits: the lower of System Settings and the hard limit */
  effective: { salaryAdvanceRs: number; estateAdvanceRs: number }
}

export const inputLimitsService = {
  get: () => apiFetch<InputLimits>('/settings/input-limits'),
}

export function useInputLimits(): InputLimits | undefined {
  const { data } = useQuery({
    queryKey: ['settings', 'input-limits'],
    queryFn: inputLimitsService.get,
    staleTime: 10 * 60_000,
  })
  return data
}

const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 })

/** The same words the server uses, so the form and the server say one thing. */
export function maxMessage(label: string, max: number, unit: 'kg' | 'Rs' | '%'): string {
  return unit === 'Rs' ? `${label} can be at most Rs ${fmt(max)}.` : `${label} can be at most ${fmt(max)} ${unit}.`
}

/** Why an amount of money is refused, or null (at least Rs 1, at most 2 decimals, at most `max`). */
export function moneyMessage(value: number, label: string, max: number | undefined, l: InputLimits | undefined): string | null {
  if (!Number.isFinite(value)) return null // the form's own "is required" says it
  if (Math.round(value * 100) / 100 !== value) return `${label} can have at most 2 decimals.`
  if (!l) return null
  if (value < l.minMoneyRs) return `${label} must be at least Rs ${fmt(l.minMoneyRs)}.`
  if (max !== undefined && value > max) return maxMessage(label, max, 'Rs')
  return null
}

/** Why the date of something that already happened is refused, or null. `today` = Sri Lanka. */
export function pastDateMessage(value: string, label: string, today: string, l: InputLimits | undefined): string | null {
  if (!value) return null
  if (value > today) return `${label} can't be in the future.`
  if (l && value < l.earliestDate) return `${label} can't be before 1 Jan 2000.`
  return null
}
