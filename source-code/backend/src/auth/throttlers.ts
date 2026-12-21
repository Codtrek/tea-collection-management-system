import { seconds, type ThrottlerOptions } from '@nestjs/throttler';
import { registerThrottler } from './register-throttle';

/**
 * Every rate limit the API enforces (keys: identity-throttler.guard.ts). One list, used by
 * AppModule and checked by throttlers.spec.ts, so a limit can't silently drop out when the module
 * wiring changes — that happened to `register` when the throttler moved onto the shared Redis
 * service.
 */
export const APP_THROTTLERS: ThrottlerOptions[] = [
  {
    // per signed-in user (identity-throttler.guard.ts); a portal page fires several
    // requests at once, and the dashboard more — 60 / 10 s (Users-Roles-Addendum §4a)
    name: 'short',
    ttl: seconds(10),
    limit: 60,
  },
  {
    name: 'medium',
    ttl: seconds(60),
    limit: 120,
  },
  {
    name: 'long',
    ttl: seconds(600),
    limit: 600,
  },
  {
    name: 'auth',
    ttl: seconds(60),
    limit: 5,
    skipIf: (context) => {
      const req = context
        .switchToHttp()
        .getRequest<{ originalUrl?: string; url?: string }>();
      const path = String(req.originalUrl ?? req.url ?? '')
        .split('?')[0]
        .toLowerCase();

      return !(
        /\/auth\/(?:mobile\/|agent\/)?(?:login|register)\/?$/.test(path) ||
        /\/admin\/auth\/(?:login|request-temp-password)\/?$/.test(path) ||
        /\/auth\/mobile\/password-reset\/(?:request|verify|confirm)\/?$/.test(
          path,
        )
      );
    },
  },
  // per client IP: 5 estate-owner sign-ups an hour (register-throttle.ts)
  registerThrottler,
];
