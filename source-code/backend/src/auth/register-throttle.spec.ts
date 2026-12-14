import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { JwtService } from '@nestjs/jwt';
import type { ThrottlerStorage } from '@nestjs/throttler';
import { IdentityThrottlerGuard } from './identity-throttler.guard';
import {
  isRegisterPath,
  REGISTER_LIMIT,
  REGISTER_WINDOW_SECONDS,
  registerThrottler,
} from './register-throttle';

const ctxFor = (url: string) =>
  ({
    switchToHttp: () => ({ getRequest: () => ({ originalUrl: url }) }),
  }) as unknown as ExecutionContext;

describe('per-IP limit on estate-owner self-registration', () => {
  it('5 per hour', () => {
    expect(REGISTER_LIMIT).toBe(5);
    expect(REGISTER_WINDOW_SECONDS).toBe(3600);
    expect(registerThrottler).toMatchObject({
      name: 'register',
      limit: 5,
      ttl: 3_600_000,
    });
  });

  it('applies to the register route only', () => {
    for (const url of [
      '/auth/mobile/register',
      '/auth/mobile/register/',
      '/auth/mobile/register?x=1',
      '/api/auth/mobile/register',
      '/AUTH/MOBILE/REGISTER',
    ])
      expect(isRegisterPath(url)).toBe(true);
    for (const url of [
      '/auth/mobile/login',
      '/auth/login',
      '/auth/mobile/register/extra',
      '/auth/mobile/estate-managers',
    ])
      expect(isRegisterPath(url)).toBe(false);
    const skipIf = registerThrottler.skipIf!;
    expect(skipIf(ctxFor('/auth/mobile/register'))).toBe(false);
    expect(skipIf(ctxFor('/search?q=ab'))).toBe(true);
  });

  it('is keyed by client IP only: two IPs get separate limits; a new phone or NIC does not', async () => {
    const guard = new IdentityThrottlerGuard(
      { throttlers: [] },
      {} as ThrottlerStorage,
      new Reflector(),
      { verifyAsync: jest.fn() } as unknown as JwtService,
    ) as unknown as {
      getTracker(req: Record<string, unknown>): Promise<string>;
      generateKey(ctx: ExecutionContext, t: string, name: string): string;
    };
    const key = async (ip: string, body: Record<string, string>) =>
      guard.generateKey(
        {} as ExecutionContext,
        await guard.getTracker({ ip, body }),
        'register',
      );
    const a1 = await key('203.0.113.1', { phone: '0711111111', nic: '1' });
    const a2 = await key('203.0.113.1', { phone: '0722222222', nic: '2' });
    const b = await key('203.0.113.2', { phone: '0711111111', nic: '1' });
    expect(a1).toBe('identity:register:ip:203.0.113.1');
    expect(a2).toBe(a1);
    expect(b).not.toBe(a1);
  });
});
