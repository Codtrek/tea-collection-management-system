/*
  Content & formatting standards (master brief §6). Define once, use everywhere.
  - Currency: Rs. 1,245,600  (thousands separator, Rs. prefix, no decimals unless cents)
  - Weight:   45,670 kg       (thousands separator, one decimal only when fractional)
  - Dates:    10 Jul 2026 (formatDate) · 10 Jul 2026, 14:30 (formatDateTime)
*/

const grouped = new Intl.NumberFormat('en-US')

/** `Rs. 1,245,600` — decimals only when the amount has cents. */
export function formatCurrency(amount: number): string {
  const hasCents = Math.round(amount * 100) % 100 !== 0
  const n = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(amount)
  return `Rs. ${n}`
}

/** `45,670 kg` — one decimal place only when the value is fractional. */
export function formatWeight(kg: number): string {
  const isFractional = Math.round(kg * 10) % 10 !== 0
  const n = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: isFractional ? 1 : 0,
    maximumFractionDigits: 1,
  }).format(kg)
  return `${n} kg`
}

/** Plain grouped number, e.g. `27` or `1,245`. */
/** `5,736.7 kg` — always one decimal: the reports' kg figure (Reports-Collection-Addendum). */
export function formatKg(kg: number): string {
  return `${new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(kg)} kg`
}

export function formatNumber(n: number): string {
  return grouped.format(n)
}

/**
 * `41.2M` / `284.7K` — abbreviated for a headline figure (EST-03's Lifetime
 * Summary strip, addendum §4). Below 1,000 falls back to the plain grouped
 * form. Callers pair this with the exact value on `title` for hover/a11y.
 */
export function formatCompact(n: number): string {
  const abs = Math.abs(n)
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (abs >= 1_000) return `${(n / 1_000).toFixed(1)}K`
  return grouped.format(n)
}

/** `Rs. 41.2M` — formatCompact with the currency prefix. */
export function formatCompactCurrency(n: number): string {
  return `Rs. ${formatCompact(n)}`
}

/** `6 yr 4 mo` / `6 yr` / `4 mo` — tenure length, used by EST-03's summary strip and EST-01's directory. */
export function formatTenure(tenureMonths: number): string {
  const years = Math.floor(tenureMonths / 12)
  const months = tenureMonths % 12
  if (years === 0) return `${months} mo`
  if (months === 0) return `${years} yr`
  return `${years} yr ${months} mo`
}

/** `6.2%` (or `+6.2%` when signed). */
export function formatPercent(value: number, signed = false): string {
  const s = value.toFixed(1)
  const sign = signed && value > 0 ? '+' : ''
  return `${sign}${s}%`
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * A bare `YYYY-MM-DD` is a calendar date, read as-is — never shifted a day by a time zone (a
 * plain `new Date('2026-07-10')` is UTC midnight). Timestamps are shown in local time.
 */
function toDate(date: Date | string): Date {
  if (typeof date !== 'string') return date
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(date)
}

/** `10 Jul 2026` throughout the portal — never DD/MM vs MM/DD ambiguous. */
export function formatDate(date: Date | string): string {
  const d = toDate(date)
  return `${String(d.getDate()).padStart(2, '0')} ${MONTHS_SHORT[d.getMonth()]} ${d.getFullYear()}`
}

/**
 * `formatDate` for a value that may be missing: null, `''` (the API sends empty strings for
 * unrecorded dates) or anything that isn't a real date gives null, so the caller can show
 * "Not recorded" instead of "NaN undefined NaN".
 */
export function formatOptionalDate(date: Date | string | null | undefined): string | null {
  if (date === null || date === undefined || date === '') return null
  const d = toDate(date)
  return Number.isNaN(d.getTime()) ? null : formatDate(d)
}

/** `10 Jul 2026, 14:30` for audit timestamps. */
export function formatDateTime(date: Date | string): string {
  const d = toDate(date)
  const hh = String(d.getHours()).padStart(2, '0')
  const min = String(d.getMinutes()).padStart(2, '0')
  return `${formatDate(d)}, ${hh}:${min}`
}

/** `12 Nov` — a short date where the year is obvious (fertilizer request labels). */
export function formatDayMonth(date: Date | string): string {
  const d = toDate(date)
  return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`
}

/** Relative time for notifications: `12m ago`, `2h ago`, `3d ago`. */
export function formatRelative(date: Date | string): string {
  const d = typeof date === 'string' ? new Date(date) : date
  const diff = Date.now() - d.getTime()
  const min = Math.floor(diff / 60000)
  if (min < 1) return 'just now'
  if (min < 60) return `${min}m ago`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}h ago`
  const day = Math.floor(hr / 24)
  if (day < 7) return `${day}d ago`
  return formatDate(d)
}

/** Mask all but the last 4 chars of a sensitive value (bank a/c), §13. */
export function maskAccount(value: string): string {
  if (value.length <= 4) return value
  return `•••• •••• ${value.slice(-4)}`
}

/**
 * Initials for avatar fallback: "K. Perera" -> "KP". Only letters and digits count, so a bracket
 * or a dash never becomes an initial: "Ambewela Estate (demo)" -> "AE" (the bracketed part is left out).
 */
export function initials(name: string): string {
  const words = name
    .replace(/\([^)]*\)/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter(Boolean)
  if (words.length === 0) return '?'
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase()
  return (words[0][0] + words[words.length - 1][0]).toUpperCase()
}
