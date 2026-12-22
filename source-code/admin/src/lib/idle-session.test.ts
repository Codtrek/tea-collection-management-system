import { beforeEach, describe, expect, it } from 'vitest'
import {
  ACTIVITY_EVENTS,
  EXPIRY_GRACE_MS,
  formatCountdown,
  idleMessage,
  idlePhase,
  readSignoutNotice,
  shouldSendHeartbeat,
  SIGNOUT_NOTICE_KEY,
  SIGNOUT_NOTICE_MAX_AGE_MS,
  syncedLastActivity,
  WARNING_MS,
  writeSignoutNotice,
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

describe('server re-check before signing out', () => {
  const iso = (ms: number) => new Date(ms).toISOString()

  it("uses only the server's own 'minutes ago', so a wrong browser clock doesn't matter", () => {
    // server: last activity 10 min ago; browser clock 7 minutes behind the server
    const clientNow = T0 - 7 * MIN
    expect(syncedLastActivity(iso(T0 - 10 * MIN), iso(T0), clientNow)).toBe(clientNow - 10 * MIN)
  })

  it('a heartbeat this tab missed: the server is newer, so the tab is active again', () => {
    const synced = syncedLastActivity(iso(T0 - 30_000), iso(T0), T0 + 61 * MIN)
    expect(idlePhase(synced, 60, T0 + 61 * MIN)).toEqual({ kind: 'active' })
  })

  it('never later than now, and falls back to now on a bad answer', () => {
    expect(syncedLastActivity(iso(T0 + MIN), iso(T0), T0)).toBe(T0)
    expect(syncedLastActivity('nonsense', iso(T0), T0)).toBe(T0)
  })
})

describe('sign-out notice shared by every tab', () => {
  beforeEach(() => {
    const store = new Map<string, string>()
    globalThis.localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    } as Storage
  })

  it('another tab reads the reason it was signed out for', () => {
    writeSignoutNotice(idleMessage(60), T0)
    expect(readSignoutNotice(T0 + 500)).toBe('Signed out after 60 minutes of inactivity.')
  })

  it('a plain sign-out carries no reason', () => {
    writeSignoutNotice(null, T0)
    expect(readSignoutNotice(T0 + 500)).toBeNull()
  })

  it('an old notice (an earlier sign-out) or a garbled one is ignored', () => {
    writeSignoutNotice('x', T0)
    expect(readSignoutNotice(T0 + SIGNOUT_NOTICE_MAX_AGE_MS + 1)).toBeNull()
    localStorage.setItem(SIGNOUT_NOTICE_KEY, '{oops')
    expect(readSignoutNotice(T0)).toBeNull()
  })
})
