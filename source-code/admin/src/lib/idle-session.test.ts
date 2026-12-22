import { describe, expect, it } from 'vitest'
import {
  ACTIVITY_EVENTS,
  EXPIRY_GRACE_MS,
  formatCountdown,
  idleMessage,
  idlePhase,
  shouldSendHeartbeat,
  WARNING_MS,
} from './idle-session'

/* The portal idle timeout, client half (Users-Roles-Addendum §4b). */

const MIN = 60_000
const T0 = Date.UTC(2026, 11, 22, 8, 0, 0)

describe('idlePhase', () => {
  it('active until 2 minutes before the limit, then a countdown', () => {
    expect(idlePhase(T0, 60, T0 + 57 * MIN)).toEqual({ kind: 'active' })
    expect(idlePhase(T0, 60, T0 + 58 * MIN)).toEqual({ kind: 'warning', remainingMs: WARNING_MS })
    expect(idlePhase(T0, 60, T0 + 59 * MIN + 30_000)).toEqual({ kind: 'warning', remainingMs: 30_000 })
  })

  it('signs out just after the server’s limit, so the server has already ended the session', () => {
    expect(idlePhase(T0, 60, T0 + 60 * MIN).kind).toBe('warning')
    expect(idlePhase(T0, 60, T0 + 60 * MIN + EXPIRY_GRACE_MS - 1).kind).toBe('warning')
    expect(idlePhase(T0, 60, T0 + 60 * MIN + EXPIRY_GRACE_MS).kind).toBe('expired')
  })

  it('follows the live setting', () => {
    expect(idlePhase(T0, 5, T0 + 3 * MIN).kind).toBe('warning')
    expect(idlePhase(T0, 240, T0 + 200 * MIN).kind).toBe('active')
  })
})

describe('heartbeat', () => {
  it('at most once a minute (the last one from any tab counts)', () => {
    expect(shouldSendHeartbeat(T0, T0 + 59_999)).toBe(false)
    expect(shouldSendHeartbeat(T0, T0 + MIN)).toBe(true)
  })

  it('only real input counts: no mouse movement, scrolling, focus or timers', () => {
    expect([...ACTIVITY_EVENTS]).toEqual(['pointerdown', 'keydown', 'popstate'])
  })
})

describe('text', () => {
  it('countdown and the sign-in message', () => {
    expect(formatCountdown(WARNING_MS)).toBe('2:00')
    expect(formatCountdown(61_000)).toBe('1:01')
    expect(formatCountdown(500)).toBe('0:01')
    expect(idleMessage(60)).toBe('Signed out after 60 minutes of inactivity.')
  })
})
