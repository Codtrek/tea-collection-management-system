import type { ExecutionContext } from '@nestjs/common';
import { seconds, type ThrottlerOptions } from '@nestjs/throttler';

/** Estate-owner self-registration (`POST /auth/mobile/register`) per client IP. */
export const REGISTER_LIMIT = 5;
export const REGISTER_WINDOW_SECONDS = 60 * 60;

const REGISTER_PATH = /^\/(?:api\/)?auth\/mobile\/register\/?$/;

/** True for the register route only (with or without a trailing slash or a query string). */
export function isRegisterPath(url: string): boolean {
  return REGISTER_PATH.test(url.split('?')[0].toLowerCase());
}

/**
 * At most 5 registrations per hour per client IP, on top of the `auth` throttle (5/min per IP
 * and account). The `auth` key includes the phone, so each new phone had a fresh bucket and
 * sign-ups from one address were effectively unlimited. Keyed by IP only
 * (IdentityThrottlerGuard), which is the real client behind our nginx (http/trust-proxy.ts).
 */
export const registerThrottler: ThrottlerOptions = {
  name: 'register',
  ttl: seconds(REGISTER_WINDOW_SECONDS),
  limit: REGISTER_LIMIT,
  skipIf: (context: ExecutionContext) => {
    const req = context
      .switchToHttp()
      .getRequest<{ originalUrl?: string; url?: string }>();
    return !isRegisterPath(String(req.originalUrl ?? req.url ?? ''));
  },
};
