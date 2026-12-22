import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { Factory } from '../users/factory.entity';
import type { User } from '../users/user.entity';
import type { JwtPayload, PortalPrincipal } from './jwt-payload.interface';
import { FACTORY_DB_ROLES, toPortalRole } from './role-map';

/** Routes a user with a temporary password may still call (everything else → 403). */
export const PASSWORD_CHANGE_PATHS = [
  '/auth/me',
  '/auth/change-password',
  '/auth/activity',
  '/auth/logout',
  '/auth/session',
];

export const PASSWORD_CHANGE_REQUIRED = 'PASSWORD_CHANGE_REQUIRED';

export const TEMP_PASSWORD_EXPIRED = 'TEMP_PASSWORD_EXPIRED';

/**
 * A temporary password past `users.temp_password_expires_at` (System Settings Part 2). Null =
 * no expiry on file. Only meaningful while the password must still be changed.
 */
export function tempPasswordExpired(
  user: Pick<User, 'must_change_password' | 'temp_password_expires_at'>,
  now: Date,
): boolean {
  return (
    user.must_change_password &&
    !!user.temp_password_expires_at &&
    new Date(user.temp_password_expires_at).getTime() <= now.getTime()
  );
}

/** 401 at sign-in, and on any request of a session still waiting for the change. */
export function tempPasswordExpiredError(): UnauthorizedException {
  return new UnauthorizedException({
    statusCode: 401,
    code: TEMP_PASSWORD_EXPIRED,
    message:
      'This temporary password has expired. Ask your Administrator for a new one.',
  });
}

/** The portal user's factory (`factory_employees.factory_id`), read from the database. */
export type PortalFactory = Pick<Factory, 'id' | 'status'>;

/**
 * Refuses a factory-side login whose factory is missing or not active (Multi-Factory-Addendum
 * §6 step 2). Shared by the per-request check and portal sign-in.
 */
export function assertFactoryOpen(factory: PortalFactory | null): number {
  if (!factory) {
    throw new UnauthorizedException("This login isn't linked to a factory.");
  }
  if (factory.status !== 'active') {
    throw new UnauthorizedException("This factory isn't open on the platform.");
  }
  return factory.id;
}

/**
 * The acting portal user's factory, for code that writes factory-owned rows. Set by the session
 * check on every request; missing only if a caller forgot to pass it, so fail closed.
 */
export function actorFactoryId(actor: { factoryId?: number }): number {
  if (actor.factoryId === undefined) {
    throw new ForbiddenException("Your login isn't linked to a factory.");
  }
  return actor.factoryId;
}

/**
 * Per-request portal session check (Users-Roles-Addendum §6). The token alone is never trusted:
 * the user row is re-read on every request, so a deactivation, role change or password reset
 * (each bumps `token_version`) takes effect on the user's very next request, not at token expiry.
 * The role handed to controllers comes from the DATABASE, not the claim, and so does the user's
 * factory: `factoryId` is what every factory-side query is scoped by.
 */
export function checkPortalSession(
  user: Pick<
    User,
    | 'id'
    | 'role'
    | 'status'
    | 'token_version'
    | 'must_change_password'
    | 'temp_password_expires_at'
  > | null,
  payload: JwtPayload,
  path: string,
  factory: PortalFactory | null,
  now: Date = new Date(),
): PortalPrincipal {
  if (!user) throw new UnauthorizedException('Account no longer exists.');
  // allow-list: only an active login may use the portal (never pending / rejected / suspended)
  if (user.status !== 'active') {
    throw new UnauthorizedException('This account has been deactivated.');
  }
  if ((payload.tv ?? 0) !== (user.token_version ?? 0)) {
    throw new UnauthorizedException(
      'Your session has ended; please sign in again.',
    );
  }
  if (!FACTORY_DB_ROLES.includes(user.role)) {
    throw new UnauthorizedException(
      'This token cannot access the factory portal.',
    );
  }
  const factoryId = assertFactoryOpen(factory);
  if (user.must_change_password) {
    if (tempPasswordExpired(user, now)) throw tempPasswordExpiredError();
    const p = path.split('?')[0].replace(/\/+$/, '').toLowerCase();
    if (!PASSWORD_CHANGE_PATHS.includes(p)) {
      throw new ForbiddenException({
        statusCode: 403,
        code: PASSWORD_CHANGE_REQUIRED,
        message: 'Change your temporary password to continue.',
      });
    }
  }
  return {
    sub: String(user.id),
    role: toPortalRole(user.role),
    tv: user.token_version ?? 0,
    factoryId,
    ...(payload.sid ? { sid: payload.sid } : {}),
  };
}
