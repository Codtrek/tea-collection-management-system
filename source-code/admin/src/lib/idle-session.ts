/*
  Portal idle timeout, client half (System Settings Part 2; Users-Roles-Addendum §4b).

  The server decides: every request is checked against `security.portalIdleMinutes`, but only
  sign-in and POST /auth/activity count as activity. This file decides WHEN the portal sends
  that heartbeat: only after real input (pointer down, key down, back/forward navigation) and
  at most once a minute, plus "Stay signed in". Data refetches, polling and /auth/me re-reads
  never send one, so they can't keep an unattended session alive.

  The time of the last heartbeat is shared by every tab through localStorage: one active tab
  keeps the others alive, and only one of them sends the heartbeat.
*/

export const LAST_ACTIVITY_KEY = 'harboost.lastActivity'
/** why the last session ended, shown once on the sign-in page */
export const SIGNOUT_REASON_KEY = 'harboost.signoutReason'

/** at most one heartbeat a minute */
export const HEARTBEAT_EVERY_MS = 60_000
/** the warning shows this long before sign-out */
export const WARNING_MS = 2 * 60_000
/** the client signs out a little after the server's limit, so the server has already ended it */
export const EXPIRY_GRACE_MS = 3_000

/** the input that counts as the user being there (not mouse movement or scrolling) */
export const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'popstate'] as const

export type IdlePhase =
  | { kind: 'active' }
  | { kind: 'warning'; remainingMs: number }
  | { kind: 'expired' }

export function idlePhase(lastActivity: number, idleMinutes: number, now: number): IdlePhase {
  const limit = lastActivity + idleMinutes * 60_000
  if (now >= limit + EXPIRY_GRACE_MS) return { kind: 'expired' }
  const remainingMs = Math.max(0, limit - now)
  if (remainingMs <= WARNING_MS) return { kind: 'warning', remainingMs }
  return { kind: 'active' }
}

/** Send a heartbeat for this input? Not within a minute of the last one (from any tab). */
export function shouldSendHeartbeat(lastActivity: number, now: number): boolean {
  return now - lastActivity >= HEARTBEAT_EVERY_MS
}

/** "1:59" */
export function formatCountdown(ms: number): string {
  const s = Math.ceil(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function idleMessage(minutes: number): string {
  return `Signed out after ${minutes} minutes of inactivity.`
}

export function readLastActivity(): number | null {
  const v = Number(localStorage.getItem(LAST_ACTIVITY_KEY))
  return Number.isFinite(v) && v > 0 ? v : null
}

export function writeLastActivity(at: number): void {
  localStorage.setItem(LAST_ACTIVITY_KEY, String(at))
}

export function clearLastActivity(): void {
  localStorage.removeItem(LAST_ACTIVITY_KEY)
}

export function setSignoutReason(message: string): void {
  sessionStorage.setItem(SIGNOUT_REASON_KEY, message)
}

/** The sign-in page reads it once (on mount), then clears it. */
export function readSignoutReason(): string | null {
  return sessionStorage.getItem(SIGNOUT_REASON_KEY)
}

export function clearSignoutReason(): void {
  sessionStorage.removeItem(SIGNOUT_REASON_KEY)
}
