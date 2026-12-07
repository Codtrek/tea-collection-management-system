import type { ExecutionContext } from '@nestjs/common';
import { APP_THROTTLERS } from './throttlers';

const ctxFor = (url: string) =>
  ({
    switchToHttp: () => ({ getRequest: () => ({ originalUrl: url }) }),
  }) as unknown as ExecutionContext;

/**
 * The API's rate limits are one list (AppModule uses it as is). The per-IP `register` limit was
 * silently lost once when the throttler wiring was rewritten; this keeps all five in place.
 */
describe('the API registers every rate limit', () => {
  it('short, medium, long, auth and the per-IP register limit', () => {
    expect(APP_THROTTLERS.map((t) => t.name)).toEqual([
      'short',
      'medium',
      'long',
      'auth',
      'register',
    ]);
    const register = APP_THROTTLERS.find((t) => t.name === 'register')!;
    expect(register).toMatchObject({ limit: 5, ttl: 3_600_000 });
  });

  it('the auth and register limits apply to sign-up, and only register is sign-up-only', () => {
    const auth = APP_THROTTLERS.find((t) => t.name === 'auth')!.skipIf!;
    const register = APP_THROTTLERS.find((t) => t.name === 'register')!.skipIf!;
    expect(auth(ctxFor('/auth/mobile/register'))).toBe(false);
    expect(register(ctxFor('/auth/mobile/register'))).toBe(false);
    expect(auth(ctxFor('/auth/mobile/login'))).toBe(false);
    expect(register(ctxFor('/auth/mobile/login'))).toBe(true);
  });
});
