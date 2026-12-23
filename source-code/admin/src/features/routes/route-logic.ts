import type { EditorAgent } from './types'

/*
  The Routes screens' rules that need no server (Routes-Addendum). The server enforces every rule
  again; these only let the user see a problem before saving.
*/

export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const
export const WEEKDAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const
/** Monday first, as the factory's week reads. */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const

/** "Mon, Wed, Fri" · "Every day" · "No days set". */
export function formatDays(days: number[]): string {
  if (days.length === 0) return 'No days set'
  if (days.length === 7) return 'Every day'
  return WEEK_ORDER.filter((d) => days.includes(d))
    .map((d) => WEEKDAY_SHORT[d])
    .join(', ')
}

function joinWords(items: string[]): string {
  if (items.length <= 1) return items.join('')
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

/* ── Stop order ─────────────────────────────────────────────────────── */

/** The list with the item at `from` moved to `to` (both 0-based); out-of-range is a no-op. */
export function moveStop<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list
  const next = [...list]
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  return next
}

export const moveUp = <T>(list: T[], i: number) => moveStop(list, i, i - 1)
export const moveDown = <T>(list: T[], i: number) => moveStop(list, i, i + 1)

/** What changed between the saved stop list and the draft (both estate ids, in order). */
export function diffStops(saved: number[], draft: number[]) {
  const was = new Set(saved)
  const added = draft.filter((id) => !was.has(id))
  const kept = draft.filter((id) => was.has(id))
  const before = saved.filter((id) => draft.includes(id))
  const reordered = kept.some((id, i) => id !== before[i])
  const removed = saved.filter((id) => !draft.includes(id))
  return { added, removed, reordered, changed: added.length + removed.length > 0 || reordered }
}

/* ── Agent clash ────────────────────────────────────────────────────── */

export interface Clash {
  routes: { id: number; code: string; name: string; days: number[] }[]
  message: string
}

/**
 * An agent runs one route a day: his other routes that share a collection day with this one.
 * Null when there's no clash (or no agent, or this route has no days yet).
 */
export function weekdayClash(agent: EditorAgent | undefined, routeId: number | null, days: number[]): Clash | null {
  if (!agent || days.length === 0) return null
  const routes = agent.routes
    .filter((r) => r.id !== routeId)
    .map((r) => ({ id: r.id, code: r.code, name: r.name, days: r.weekdays.filter((d) => days.includes(d)) }))
    .filter((r) => r.days.length > 0)
  if (routes.length === 0) return null
  const parts = routes.map(
    (r) => `${r.name} (${r.code}) on ${joinWords(WEEK_ORDER.filter((d) => r.days.includes(d)).map((d) => WEEKDAY_LONG[d]))}`,
  )
  return {
    routes,
    message: `${agent.name} already runs ${joinWords(parts)}. An agent can run only one route a day: change this route's days or pick another agent.`,
  }
}

/* ── Details form ───────────────────────────────────────────────────── */

export const ROUTE_CODE_PATTERN = /^[A-Z0-9-]{1,20}$/

/** What a typed code is stored as: trimmed, upper-case, inner spaces as dashes (as the server does). */
export function normaliseCode(input: string): string {
  return input.trim().toUpperCase().replace(/\s+/g, '-')
}

export interface DetailsDraft {
  name: string
  code: string
  area: string
  weekdays: number[]
}

export type DetailsErrors = Partial<Record<keyof DetailsDraft, string>>

/** The code may be left empty on a new route: the server suggests one ("R7"). */
export function validateDetails(d: DetailsDraft, opts: { codeRequired: boolean }): DetailsErrors {
  const errors: DetailsErrors = {}
  const name = d.name.trim()
  if (!name) errors.name = 'Give the route a name.'
  else if (name.length > 100) errors.name = 'A route name is at most 100 characters.'
  const code = normaliseCode(d.code)
  if (!code) {
    if (opts.codeRequired) errors.code = 'Give the route a code.'
  } else if (!ROUTE_CODE_PATTERN.test(code)) {
    errors.code = 'A code is 1–20 letters, digits or dashes.'
  }
  if (d.area.length > 500) errors.area = 'The area is at most 500 characters.'
  if (d.weekdays.some((x) => !Number.isInteger(x) || x < 0 || x > 6)) errors.weekdays = 'Pick days of the week.'
  return errors
}
