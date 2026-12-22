import type { AppRole } from './role-map';

/** Factory portal and Estate Owner/Manager token. */
export interface JwtPayload {
  /** users.id, as a string (JWT `sub` convention). */
  sub: string;
  role: AppRole;
  /** `users.token_version` when the token was issued; a mismatch ends the session. */
  tv?: number;
  /**
   * Factory portal only: the `portal_sessions` row this token belongs to (idle timeout,
   * Users-Roles-Addendum §4b). A portal token without one is refused.
   */
  sid?: string;
}

/** Platform-only token. The factory JWT strategy never accepts this role. */
export interface PlatformJwtPayload {
  sub: string;
  role: 'SUPER_ADMIN';
  tv?: number;
}

export interface PlatformPrincipal extends PlatformJwtPayload {
  name: string;
  email: string;
  mustChangePassword: boolean;
}

/**
 * What a portal request carries as `req.user` after the session check: the token's claims as
 * re-read from the database, plus the user's factory. Never read from the token itself.
 */
export interface PortalPrincipal extends JwtPayload {
  /** `factory_employees.factory_id` of the signed-in user. */
  factoryId: number;
}

/**
 * Mobile collection-agent token. Same signing secret, different `role` — the portal
 * strategy refuses it and the agent strategy refuses portal tokens, so neither
 * audience can call the other's API.
 */
export interface AgentJwtPayload {
  sub: string;
  role: 'CollectionAgent';
  /** `users.token_version` at issue; missing on tokens from before it existed (= 0). See agent-session.ts. */
  tv?: number;
  /** Issued-at (seconds), set by jsonwebtoken; drives the sliding refresh. */
  iat?: number;
}

export const AGENT_ROLE = 'CollectionAgent' as const;
