import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { JwtService } from '@nestjs/jwt';
import type { User } from '../users/user.entity';
import { DEFAULT_SECURITY_SETTINGS } from './security-settings';
import { AGENT_ROLE, type AgentJwtPayload } from './jwt-payload.interface';
import {
  assertFactoryOpen,
  tempPasswordExpired,
  tempPasswordExpiredError,
  type PortalFactory,
} from './session-check';

/**
 * Mobile collection-agent sessions (Users-Roles-Addendum §4a).
 *
 * - A token lasts `system_settings.security.agentSessionDays` (default 30, 7–90) and slides: once
 *   it is more than a day old, every successful agent response carries a fresh token in
 *   `X-Session-Token` (AgentSessionInterceptor), which the app saves. An agent who uses the app
 *   at least once in that many days stays signed in, offline route days included.
 * - The length is also checked against `iat` on every request, so shortening the setting
 *   applies at once; lengthening applies from the next renewal.
 * - Like the portal, the token alone is never trusted: the user row is re-read on every request.
 *   A suspended login, or a token whose `tv` differs from `users.token_version`, is refused. The
 *   version is bumped on password change, deactivation and logout, so those end the session at
 *   once.
 * - The agent's factory must be on file and active (Multi-Factory-Addendum §6 step 2).
 * - Tokens issued before `tv` existed carry none; it counts as 0 (the column's default), so
 *   nobody is signed out by the deploy, and their first response upgrades them.
 */
/** The default length; the live one is `security.agentSessionDays`. */
export const AGENT_TOKEN_TTL = `${DEFAULT_SECURITY_SETTINGS.agentSessionDays}d`;
/** A token older than this gets a fresh one on its next successful call. */
export const AGENT_REFRESH_AFTER_SECONDS = 24 * 60 * 60;
export const SESSION_TOKEN_HEADER = 'X-Session-Token';

/** Routes an agent with a temporary password may still call. */
export const AGENT_PASSWORD_CHANGE_PATHS = [
  '/auth/agent/change-password',
  '/auth/agent/logout',
];

/**
 * What the agent strategy hands on as `req.user`: the checked claims plus the live session
 * length, which the interceptor uses to renew. `sessionDays` is never put into a token.
 */
export interface AgentPrincipal extends AgentJwtPayload {
  sessionDays: number;
  /** The agent's factory, re-read from the database on every request; never put into a token. */
  factoryId: number;
}

export function checkAgentSession(
  user: Pick<
    User,
    | 'id'
    | 'role'
    | 'status'
    | 'token_version'
    | 'must_change_password'
    | 'temp_password_expires_at'
  > | null,
  payload: AgentJwtPayload,
  path: string,
  factory: PortalFactory | null,
  sessionDays: number = DEFAULT_SECURITY_SETTINGS.agentSessionDays,
  now: Date = new Date(),
): AgentPrincipal {
  if (payload.role !== AGENT_ROLE) {
    throw new UnauthorizedException(
      'This endpoint is for collection agents only.',
    );
  }
  if (!user || user.role !== 'collection_agent') {
    throw new UnauthorizedException('This login no longer exists.');
  }
  if (user.status !== 'active') {
    throw new UnauthorizedException(
      'This login has been suspended. Contact your factory.',
    );
  }
  if (
    (payload.tv ?? 0) !== (user.token_version ?? 0) ||
    sessionTooOld(payload, sessionDays, now)
  ) {
    throw new UnauthorizedException(
      'Your session has ended. Please sign in again.',
    );
  }
  const factoryId = assertFactoryOpen(factory);
  if (user.must_change_password) {
    if (tempPasswordExpired(user, now)) throw tempPasswordExpiredError();
    const p = path.split('?')[0].replace(/\/+$/, '').toLowerCase();
    if (!AGENT_PASSWORD_CHANGE_PATHS.includes(p)) {
      throw new ForbiddenException('Change your temporary password first.');
    }
  }
  // `tv` from the DATABASE, so a refreshed token carries the version that was just checked.
  return {
    sub: String(user.id),
    role: AGENT_ROLE,
    tv: user.token_version ?? 0,
    iat: payload.iat,
    sessionDays,
    factoryId,
  };
}

/** Older than the current session length (a token without `iat` is left to its own `exp`). */
export function sessionTooOld(
  payload: Pick<AgentJwtPayload, 'iat'>,
  sessionDays: number,
  now: Date,
): boolean {
  return (
    typeof payload.iat === 'number' &&
    now.getTime() / 1000 - payload.iat > sessionDays * 24 * 60 * 60
  );
}

export function signAgentToken(
  jwt: JwtService,
  userId: number,
  tokenVersion: number,
  sessionDays: number = DEFAULT_SECURITY_SETTINGS.agentSessionDays,
): string {
  const payload: AgentJwtPayload = {
    sub: String(userId),
    role: AGENT_ROLE,
    tv: tokenVersion,
  };
  return jwt.sign(payload, { expiresIn: `${sessionDays}d` });
}

/** True when the (already validated) token is old enough to be renewed. */
export function needsRefresh(
  payload: Pick<AgentJwtPayload, 'iat'>,
  nowSeconds: number,
): boolean {
  return (
    typeof payload.iat === 'number' &&
    nowSeconds - payload.iat > AGENT_REFRESH_AFTER_SECONDS
  );
}
