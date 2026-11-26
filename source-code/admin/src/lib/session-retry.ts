import { ApiError } from './api'

/*
  What session restore (token → /auth/me) does after a failed attempt. A 429 means the server is
  busy, not that the session is over: wait as long as it asks and try again, as often as needed,
  so a busy server never sends anyone to the sign-in page. Only a 401 ends the session.
*/
export type HydrationStep =
  | { kind: 'busy'; waitMs: number }
  | { kind: 'retry'; waitMs: number }
  | { kind: 'give-up' }

/** Wait at least this long, and at most this long, after a 429. */
export const BUSY_MIN_S = 1
export const BUSY_MAX_S = 120
/** When a 429 carries no Retry-After. */
export const BUSY_DEFAULT_S = 5
/** Network errors and 5xx: a few quick retries, then the shell decides. */
export const TRANSIENT_RETRIES = 3

export function nextHydrationStep(err: unknown, transientAttempt: number): HydrationStep {
  if (!(err instanceof ApiError)) return { kind: 'give-up' }
  if (err.status === 429) {
    const seconds = Math.min(BUSY_MAX_S, Math.max(BUSY_MIN_S, err.retryAfter ?? BUSY_DEFAULT_S))
    return { kind: 'busy', waitMs: seconds * 1000 }
  }
  if ((err.status === 0 || err.status >= 500) && transientAttempt < TRANSIENT_RETRIES) {
    return { kind: 'retry', waitMs: 1500 * (transientAttempt + 1) }
  }
  return { kind: 'give-up' }
}
