import { useEffect, useRef, useState } from 'react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import {
  ACTIVITY_EVENTS,
  formatCountdown,
  idlePhase,
  LAST_ACTIVITY_KEY,
  readLastActivity,
  RECHECK_EVERY_MS,
  shouldSendHeartbeat,
  writeLastActivity,
} from '@/lib/idle-session'

/*
  Signs a portal user out after `idleMinutes` without activity (Users-Roles-Addendum §4b), with
  a warning two minutes before. Mounted by AuthProvider while someone is signed in.

  Only real input counts — pointer down, key down, back/forward — and it reaches the server as
  one heartbeat a minute at most (`onHeartbeat` → POST /auth/activity). Nothing else this page
  does (refetches, polling, /auth/me) sends one. The last heartbeat time is shared by all tabs
  through localStorage, so the timer and the warning match the server's view.

  When this tab's limit passes it asks the server before signing out (`onExpire`): if the server
  still holds the session — another tab's activity this tab missed, or a browser clock that is
  off — it takes the server's time and carries on. It asks again at most every 10 s.
*/
export function IdleWatcher({
  idleMinutes,
  onHeartbeat,
  onExpire,
  onSignOut,
}: {
  idleMinutes: number
  /** POST /auth/activity; records the time on success */
  onHeartbeat: () => Promise<void>
  /** the limit passed: check with the server; resolves true when the session has ended */
  onExpire: () => Promise<boolean>
  onSignOut: () => void
}) {
  const [now, setNow] = useState(() => Date.now())
  const [last, setLast] = useState(() => readLastActivity() ?? Date.now())
  const sending = useRef(false)
  const expired = useRef(false)
  const checking = useRef(false)
  const lastCheck = useRef(0)
  /** "Stay signed in": a heartbeat now, whatever the minute rule says */
  const stayRef = useRef<() => void>(() => undefined)
  // the latest callbacks and limit, for listeners registered once
  const latest = useRef({ idleMinutes, onHeartbeat, onExpire })
  useEffect(() => {
    latest.current = { idleMinutes, onHeartbeat, onExpire }
  }, [idleMinutes, onHeartbeat, onExpire])

  // a session with no recorded activity (e.g. signed in before this release) starts its clock now
  useEffect(() => {
    if (readLastActivity() === null) writeLastActivity(Date.now())
  }, [])

  useEffect(() => {
    const beat = (force: boolean) => {
      if (expired.current || sending.current) return
      const at = readLastActivity() ?? 0
      if (!force && !shouldSendHeartbeat(at, Date.now())) return
      sending.current = true
      latest.current
        .onHeartbeat()
        .then(() => setLast(readLastActivity() ?? Date.now()))
        .catch(() => undefined)
        .finally(() => {
          sending.current = false
        })
    }
    const onInput = () => beat(false)
    for (const e of ACTIVITY_EVENTS) window.addEventListener(e, onInput, { capture: true, passive: true })
    const tick = window.setInterval(() => {
      const t = Date.now()
      const at = readLastActivity() ?? t
      setNow(t)
      setLast(at)
      if (
        !expired.current &&
        !checking.current &&
        t - lastCheck.current >= RECHECK_EVERY_MS &&
        idlePhase(at, latest.current.idleMinutes, t).kind === 'expired'
      ) {
        checking.current = true
        lastCheck.current = t
        latest.current
          .onExpire()
          .then((ended) => {
            if (ended) expired.current = true
            else setLast(readLastActivity() ?? Date.now())
          })
          .catch(() => undefined)
          .finally(() => {
            checking.current = false
          })
      }
    }, 1000)
    // another tab's heartbeat (or server re-check) shows here at once, not at the next tick
    const onStorage = (e: StorageEvent) => {
      if (e.key === LAST_ACTIVITY_KEY && e.newValue) setLast(Number(e.newValue) || Date.now())
    }
    window.addEventListener('storage', onStorage)
    stayRef.current = () => beat(true)
    return () => {
      for (const e of ACTIVITY_EVENTS) window.removeEventListener(e, onInput, { capture: true })
      window.removeEventListener('storage', onStorage)
      window.clearInterval(tick)
    }
  }, [])

  const phase = idlePhase(last, idleMinutes, now)
  if (phase.kind !== 'warning') return null

  return (
    <Modal
      open
      onClose={() => stayRef.current()}
      title="Are you still there?"
      hideClose
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onSignOut}>
            Sign out
          </Button>
          <Button onClick={() => stayRef.current()} autoFocus>
            Stay signed in
          </Button>
        </div>
      }
    >
      <p className="text-sm text-text" role="timer" aria-live="polite">
        You’ll be signed out in <span className="font-semibold tabular-nums">{formatCountdown(phase.remainingMs)}</span>{' '}
        for inactivity.
      </p>
      <p className="mt-2 text-xs text-text-muted">
        For security, the portal signs you out after {idleMinutes} minutes without activity. Anything you haven’t saved
        will be lost.
      </p>
    </Modal>
  )
}
