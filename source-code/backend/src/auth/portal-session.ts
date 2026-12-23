import { UnauthorizedException } from '@nestjs/common';
import type { PortalSessionEntity } from './portal-session.entity';

/**
 * Portal idle timeout (System Settings Part 2; Users-Roles-Addendum §4b). Pure rules, so the
 * unit tests need no database.
 *
 * Only user activity counts. The server does not try to tell a click from a refetch: ordinary
 * requests are CHECKED against the limit but never move `last_active_at`. Only sign-in and
 * `POST /auth/activity` do, and the portal sends that heartbeat only from real input (pointer,
 * key, navigation) and from "Stay signed in". A window-focus refetch, a poll or an `/auth/me`
 * re-read has no input behind it, so it cannot keep a session alive. The server trusts the
 * heartbeat: this protects an unattended PC, not against a tampered client.
 */

export const SESSION_IDLE = 'SESSION_IDLE';
export const SESSION_ENDED = 'SESSION_ENDED';

export type SessionVerdict =
  | { kind: 'ok' }
  /** the session just went idle: end it (once) and refuse */
  | { kind: 'idle'; idleMinutes: number }
  /** no session id in the token, no such session, or it already ended */
  | { kind: 'ended' };

export function sessionVerdict(
  session: Pick<PortalSessionEntity, 'lastActiveAt' | 'endedAt'> | null,
  idleMinutes: number,
  now: Date,
): SessionVerdict {
  if (!session || session.endedAt) return { kind: 'ended' };
  const idleMs = now.getTime() - new Date(session.lastActiveAt).getTime();
  if (idleMs > idleMinutes * 60_000) return { kind: 'idle', idleMinutes };
  return { kind: 'ok' };
}

export function idleMessage(minutes: number): string {
  return `Signed out after ${minutes} minutes of inactivity.`;
}

/** 401 with a code, so the portal's sign-in page can say why. */
export function sessionRefusal(
  v: Exclude<SessionVerdict, { kind: 'ok' }>,
): UnauthorizedException {
  return v.kind === 'idle'
    ? new UnauthorizedException({
        statusCode: 401,
        code: SESSION_IDLE,
        message: idleMessage(v.idleMinutes),
      })
    : new UnauthorizedException({
        statusCode: 401,
        code: SESSION_ENDED,
        message: 'Your session has ended; please sign in again.',
      });
}
