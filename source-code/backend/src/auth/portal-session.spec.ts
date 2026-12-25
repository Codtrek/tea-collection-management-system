import { UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import type { Repository } from 'typeorm';
import type { RolePermissionEntity } from '../admin/role-permission.entity';
import type { AuditService } from '../audit/audit.service';
import type { AgentDirectoryService } from '../dispatch/agent-directory.service';
import type { FactoryEmployee } from '../users/factory-employee.entity';
import type { User } from '../users/user.entity';
import type { UsersService } from '../users/users.service';
import { AuthService, SIGN_IN_FAILED } from './auth.service';
import type { JwtPayload } from './jwt-payload.interface';
import { JwtStrategy } from './jwt.strategy';
import { SESSION_ENDED, SESSION_IDLE, sessionVerdict } from './portal-session';
import type {
  PortalSessionEndReason,
  PortalSessionEntity,
} from './portal-session.entity';
import type { PortalSessionService } from './portal-session.service';
import {
  DEFAULT_SECURITY_SETTINGS,
  type SecuritySettingsService,
} from './security-settings';
import { PASSWORD_CHANGE_PATHS, TEMP_PASSWORD_EXPIRED } from './session-check';

const MIN = 60_000;

/** In-memory `portal_sessions`, with the same "an ended row never comes back" rule. */
class FakeSessions {
  rows = new Map<string, PortalSessionEntity>();
  private n = 0;
  start(userId: number, now = new Date()): Promise<string> {
    const id = `s${++this.n}`;
    this.rows.set(id, {
      id,
      userId,
      createdAt: now,
      lastActiveAt: now,
      endedAt: null,
      endReason: null,
    });
    return Promise.resolve(id);
  }
  find(id: string) {
    return Promise.resolve(this.rows.get(id) ?? null);
  }
  touch(id: string, now = new Date()) {
    const r = this.rows.get(id);
    if (r && !r.endedAt) r.lastActiveAt = now;
    return Promise.resolve();
  }
  end(id: string, reason: PortalSessionEndReason, now = new Date()) {
    const r = this.rows.get(id);
    if (!r || r.endedAt) return Promise.resolve(false);
    r.endedAt = now;
    r.endReason = reason;
    return Promise.resolve(true);
  }
  endAllForUser(
    userId: number,
    reason: PortalSessionEndReason,
    now = new Date(),
    keep?: string,
  ) {
    for (const r of this.rows.values()) {
      if (r.userId === userId && !r.endedAt && r.id !== keep) {
        r.endedAt = now;
        r.endReason = reason;
      }
    }
    return Promise.resolve();
  }
}

const asSessions = (f: FakeSessions) => f as unknown as PortalSessionService;

function securityOf(patch: Partial<typeof DEFAULT_SECURITY_SETTINGS> = {}) {
  const value = { ...DEFAULT_SECURITY_SETTINGS, ...patch };
  return {
    value,
    svc: {
      get: () => Promise.resolve(value),
    } as unknown as SecuritySettingsService,
  };
}

function admin(patch: Partial<User> = {}): User {
  return {
    id: 1,
    name: 'A. Bandara',
    phone: '0771234567',
    role: 'factory_admin',
    status: 'active',
    token_version: 0,
    must_change_password: false,
    temp_password_expires_at: null,
    ...patch,
  } as User;
}

describe('sessionVerdict (pure)', () => {
  const now = new Date('2026-12-22T08:00:00Z');
  const at = (minAgo: number) => new Date(now.getTime() - minAgo * MIN);

  it('ok within the limit, idle past it, ended when missing or ended', () => {
    expect(
      sessionVerdict({ lastActiveAt: at(60), endedAt: null }, 60, now),
    ).toEqual({ kind: 'ok' });
    expect(
      sessionVerdict({ lastActiveAt: at(61), endedAt: null }, 60, now),
    ).toEqual({ kind: 'idle', idleMinutes: 60 });
    expect(sessionVerdict(null, 60, now)).toEqual({ kind: 'ended' });
    expect(
      sessionVerdict({ lastActiveAt: at(1), endedAt: at(0) }, 60, now),
    ).toEqual({ kind: 'ended' });
  });

  it('a shorter limit applies at once', () => {
    const s = { lastActiveAt: at(20), endedAt: null };
    expect(sessionVerdict(s, 60, now).kind).toBe('ok');
    expect(sessionVerdict(s, 15, now).kind).toBe('idle');
  });
});

describe('JwtStrategy — idle timeout on every portal request', () => {
  function setup(user = admin(), idleMinutes = 60) {
    const sessions = new FakeSessions();
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const strategy = new JwtStrategy(
      { getOrThrow: () => 'secret' } as unknown as ConfigService,
      {
        findOne: jest.fn().mockResolvedValue(user),
      } as unknown as Repository<User>,
      {
        findOne: jest
          .fn()
          .mockResolvedValue({ factory: { id: 1, status: 'active' } }),
      } as unknown as Repository<FactoryEmployee>,
      asSessions(sessions),
      securityOf({ portalIdleMinutes: idleMinutes }).svc,
      audit as unknown as AuditService,
    );
    const call = (payload: JwtPayload, url = '/collections') =>
      strategy.validate({ originalUrl: url } as never, payload);
    return { sessions, audit, call };
  }
  const token = (sid?: string): JwtPayload => ({
    sub: '1',
    role: 'Administrator',
    tv: 0,
    ...(sid ? { sid } : {}),
  });
  const codeOf = async (p: Promise<unknown>) => {
    const e = (await p.catch((x: unknown) => x)) as UnauthorizedException;
    expect(e).toBeInstanceOf(UnauthorizedException);
    return e.getResponse() as { code?: string; message?: string };
  };

  it('accepts an active session and hands on its sid — without counting the request as activity', async () => {
    const { sessions, call } = setup();
    const sid = await sessions.start(1, new Date(Date.now() - 30 * MIN));
    const before = sessions.rows.get(sid)!.lastActiveAt;
    await expect(call(token(sid))).resolves.toMatchObject({
      sid,
      factoryId: 1,
    });
    // a refetch, a poll, an /auth/me re-read: none of them moves last_active_at
    await call(token(sid), '/auth/me');
    expect(sessions.rows.get(sid)!.lastActiveAt).toBe(before);
  });

  it('ends an idle session once, audits it once, and refuses with SESSION_IDLE then SESSION_ENDED', async () => {
    const { sessions, audit, call } = setup();
    const sid = await sessions.start(1, new Date(Date.now() - 61 * MIN));
    expect(await codeOf(call(token(sid)))).toEqual({
      statusCode: 401,
      code: SESSION_IDLE,
      message: 'Signed out after 60 minutes of inactivity.',
    });
    expect(sessions.rows.get(sid)).toMatchObject({ endReason: 'idle' });
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledWith(expect.anything(), {
      action: 'Signed out after inactivity',
      module: 'Administration',
      record: 'USR-0001 A. Bandara',
      recordHref: '/admin/users',
      details: 'No activity for 60 minutes; the session was ended',
    });
    // the ended session never comes back, even with a heartbeat
    await sessions.touch(sid);
    expect((await codeOf(call(token(sid)))).code).toBe(SESSION_ENDED);
    expect(audit.record).toHaveBeenCalledTimes(1);
  });

  it('refuses a token with no session (issued before the deploy) and a session of another user', async () => {
    const { sessions, call } = setup();
    expect((await codeOf(call(token()))).code).toBe(SESSION_ENDED);
    const other = await sessions.start(2);
    expect((await codeOf(call(token(other)))).code).toBe(SESSION_ENDED);
  });

  it('the live setting decides: 15 minutes ends a 20-minute-old session', async () => {
    const { sessions, call } = setup(admin(), 15);
    const sid = await sessions.start(1, new Date(Date.now() - 20 * MIN));
    expect(await codeOf(call(token(sid)))).toMatchObject({
      code: SESSION_IDLE,
      message: 'Signed out after 15 minutes of inactivity.',
    });
  });

  it('a session still waiting on an expired temporary password is refused', async () => {
    const { sessions, call } = setup(
      admin({
        must_change_password: true,
        temp_password_expires_at: new Date(Date.now() - MIN),
      }),
    );
    const sid = await sessions.start(1);
    expect((await codeOf(call(token(sid), '/auth/me'))).code).toBe(
      TEMP_PASSWORD_EXPIRED,
    );
  });
});

describe('AuthService — portal sessions and temporary-password expiry', () => {
  async function setup(userPatch: Partial<User> = {}, idleMinutes = 60) {
    const user = admin({
      password_hash: await bcrypt.hash('Right-pass-1', 4),
      ...userPatch,
    });
    const usersService = {
      findByPhone: jest.fn().mockResolvedValue(user),
      findById: jest.fn().mockResolvedValue(user),
      markLogin: jest.fn().mockResolvedValue(undefined),
      setPassword: jest.fn().mockResolvedValue(1),
      setLoginFailures: jest.fn().mockResolvedValue(undefined),
      getProfile: jest.fn().mockResolvedValue({
        name: 'A. Bandara',
        factory: 'F',
        factoryRef: { id: 1, status: 'active' },
      }),
    };
    const sign = jest.fn((p: JwtPayload) => JSON.stringify(p));
    const sessions = new FakeSessions();
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const svc = new AuthService(
      usersService as unknown as UsersService,
      { sign } as unknown as JwtService,
      {
        find: jest.fn().mockResolvedValue([]),
      } as unknown as Repository<RolePermissionEntity>,
      {} as AgentDirectoryService,
      audit as unknown as AuditService,
      asSessions(sessions),
      securityOf({ portalIdleMinutes: idleMinutes }).svc,
    );
    const claims = (t: string) => JSON.parse(t) as JwtPayload;
    return { svc, sessions, audit, usersService, claims };
  }

  it('sign-in starts a session, puts its id in the token, and tells the portal the idle limit', async () => {
    const { svc, sessions, claims } = await setup({}, 45);
    const res = await svc.login('0771234567', 'Right-pass-1');
    const { sid } = claims(res.accessToken);
    expect(sid).toBeDefined();
    expect(sessions.rows.get(sid!)).toMatchObject({ userId: 1, endedAt: null });
    expect(res.user.idleMinutes).toBe(45);
  });

  it('an expired temporary password is refused after the right password — and audited', async () => {
    const { svc, sessions, audit } = await setup({
      must_change_password: true,
      temp_password_expires_at: new Date(Date.now() - MIN),
    });
    const e = (await svc
      .login('0771234567', 'Right-pass-1')
      .catch((x: unknown) => x)) as UnauthorizedException;
    expect(e.getResponse()).toMatchObject({
      code: TEMP_PASSWORD_EXPIRED,
      message:
        'This temporary password has expired. Ask your Administrator for a new one.',
    });
    expect(audit.record).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'Sign-in refused: temporary password expired',
      }),
    );
    expect(sessions.rows.size).toBe(0);
  });

  it('a wrong password with an expired temporary password still gets the one generic answer', async () => {
    const { svc } = await setup({
      must_change_password: true,
      temp_password_expires_at: new Date(Date.now() - MIN),
    });
    await expect(svc.login('0771234567', 'wrong')).rejects.toThrow(
      SIGN_IN_FAILED,
    );
  });

  it('a temporary password still in date signs in (and must be changed)', async () => {
    const { svc } = await setup({
      must_change_password: true,
      temp_password_expires_at: new Date(Date.now() + 60 * MIN),
    });
    await expect(
      svc.login('0771234567', 'Right-pass-1'),
    ).resolves.toMatchObject({ mustChangePassword: true });
  });

  it('password change keeps this session and ends every other one', async () => {
    const { svc, sessions, claims } = await setup();
    const here = await sessions.start(1);
    const elsewhere = await sessions.start(1);
    const res = await svc.changePortalPassword(
      1,
      {
        currentPassword: 'Right-pass-1',
        newPassword: 'New-pass-22',
        confirmPassword: 'New-pass-22',
      },
      here,
    );
    expect(claims(res.accessToken).sid).toBe(here);
    expect(sessions.rows.get(here)!.endedAt).toBeNull();
    expect(sessions.rows.get(elsewhere)).toMatchObject({
      endReason: 'password_changed',
    });
  });

  it('a wrong password with an expired temporary password gets the normal message (reveals nothing)', async () => {
    const { svc, audit } = await setup({
      must_change_password: true,
      temp_password_expires_at: new Date(Date.now() - MIN),
    });
    const e = (await svc
      .login('0771234567', 'Wrong-pass-1')
      .catch((x: unknown) => x)) as UnauthorizedException;
    expect(e).toBeInstanceOf(UnauthorizedException);
    expect(e.getResponse()).not.toMatchObject({ code: TEMP_PASSWORD_EXPIRED });
    expect(e.message).toBe('Incorrect phone number or password.');
    expect(audit.record).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'Sign-in refused: temporary password expired',
      }),
    );
  });

  it('agent sign-in refuses an expired temporary password too (after the right password)', async () => {
    const { svc } = await setup({
      role: 'collection_agent',
      must_change_password: true,
      temp_password_expires_at: new Date(Date.now() - MIN),
    });
    const e = (await svc
      .agentLogin('0771234567', 'Right-pass-1')
      .catch((x: unknown) => x)) as UnauthorizedException;
    expect(e.getResponse()).toMatchObject({ code: TEMP_PASSWORD_EXPIRED });
  });

  it('activity moves last_active_at; logout ends the session', async () => {
    const { svc, sessions } = await setup({}, 30);
    const sid = await sessions.start(1, new Date(Date.now() - 10 * MIN));
    const before = sessions.rows.get(sid)!.lastActiveAt.getTime();
    await expect(svc.portalActivity(sid)).resolves.toEqual({
      ok: true,
      idleMinutes: 30,
    });
    expect(sessions.rows.get(sid)!.lastActiveAt.getTime()).toBeGreaterThan(
      before,
    );
    await svc.portalLogout(sid);
    expect(sessions.rows.get(sid)).toMatchObject({ endReason: 'logout' });
  });

  it('GET /auth/session reports the server view and never counts as activity', async () => {
    const { svc, sessions } = await setup({}, 30);
    const at = new Date(Date.now() - 10 * MIN);
    const sid = await sessions.start(1, at);
    const res = await svc.portalSession(sid);
    expect(res).toMatchObject({
      lastActiveAt: at.toISOString(),
      idleMinutes: 30,
    });
    expect(Date.parse(res.serverNow)).toBeGreaterThanOrEqual(at.getTime());
    expect(sessions.rows.get(sid)!.lastActiveAt.getTime()).toBe(at.getTime());
  });

  it('/auth/session is reachable while a password change is pending (like activity and logout)', () => {
    expect(PASSWORD_CHANGE_PATHS).toContain('/auth/session');
  });
});
