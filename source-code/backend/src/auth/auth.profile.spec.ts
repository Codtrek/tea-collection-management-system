import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
  ValidationPipe,
} from '@nestjs/common';
import type { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { QueryFailedError, type Repository } from 'typeorm';
import type { RolePermissionEntity } from '../admin/role-permission.entity';
import type { AgentDirectoryService } from '../dispatch/agent-directory.service';
import type { User } from '../users/user.entity';
import { UsersService } from '../users/users.service';
import { EMAIL_TAKEN } from '../users/user-email';
import {
  AuthService,
  CURRENT_PASSWORD_WRONG,
  PASSWORDS_DONT_MATCH,
  SAME_PASSWORD,
} from './auth.service';
import { PASSWORD_RULE_TEXT } from './password-rule';
import type { PortalSessionService } from './portal-session.service';
import { AuthController } from './auth.controller';
import { UpdateProfileDto } from './dto/update-profile.dto';

const OLD = 'Right-pass-1';
const NEW = 'Brand-new-pass-2';

/** Profile (PATCH /auth/me, POST /auth/change-password) for a factory Officer, user 2. */
async function setup(patch: Partial<User> = {}) {
  const user = {
    id: 2,
    name: 'S. Fernando',
    phone: '0771234568',
    role: 'factory_officer',
    status: 'active',
    email: null,
    must_change_password: false,
    token_version: 3,
    failed_login_count: 0,
    locked_until: null,
    password_hash: await bcrypt.hash(OLD, 4),
    ...patch,
  } as User;
  const others = [
    { id: 7, email: 'taken@example.com' } as User,
    { id: 8, email: null } as User,
  ];
  let staff = true;
  const usersService = {
    findById: jest.fn().mockResolvedValue(user),
    setPassword: jest.fn().mockResolvedValue(4),
    getProfile: jest.fn().mockResolvedValue({
      name: 'S. Fernando',
      factory: 'F',
      factoryRef: { id: 1, status: 'active' },
    }),
    getStaffContact: jest.fn(() =>
      Promise.resolve(
        staff ? { email: user.email ?? null, nic: '199012345678' } : null,
      ),
    ),
    allUsers: jest.fn(() => Promise.resolve([user, ...others])),
    setOwnEmail: jest.fn((id: number, email: string | null) => {
      user.email = email;
      return Promise.resolve();
    }),
    setLoginFailures: jest.fn(
      (id: number, count: number, until: Date | null) => {
        user.failed_login_count = count;
        user.locked_until = until;
        return Promise.resolve();
      },
    ),
  };
  const sign = jest.fn((p: object) => `jwt:${JSON.stringify(p)}`);
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const sessions = {
    find: jest.fn((sid: string) =>
      Promise.resolve(
        sid === 'here' ? { id: 'here', userId: 2, endedAt: null } : null,
      ),
    ),
    start: jest.fn().mockResolvedValue('fresh'),
    endAllForUser: jest.fn().mockResolvedValue(undefined),
  };
  const svc = new AuthService(
    usersService as unknown as UsersService,
    { sign } as unknown as JwtService,
    {
      find: jest.fn().mockResolvedValue([]),
    } as unknown as Repository<RolePermissionEntity>,
    {} as AgentDirectoryService,
    audit as never,
    sessions as unknown as PortalSessionService,
  );
  const change = (
    currentPassword: string,
    newPassword: string,
    confirmPassword = newPassword,
    sid = 'here',
  ) =>
    svc.changePortalPassword(
      2,
      { currentPassword, newPassword, confirmPassword },
      sid,
    );
  return {
    svc,
    user,
    usersService,
    sign,
    audit,
    sessions,
    change,
    noStaff: () => (staff = false),
  };
}

describe('Profile — change password (POST /auth/change-password)', () => {
  let logs: jest.SpyInstance[];
  beforeEach(() => {
    logs = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((m) =>
      jest.spyOn(Logger.prototype, m).mockImplementation(() => undefined),
    );
  });
  afterEach(() => logs.forEach((s) => s.mockRestore()));

  it('refuses a wrong current password, and the wrong attempt counts', async () => {
    const { change, usersService, user } = await setup();
    // 400, not 401: the session is fine (the portal signs out on any 401)
    await expect(change('Wrong-pass-9', NEW)).rejects.toThrow(
      new BadRequestException(CURRENT_PASSWORD_WRONG),
    );
    expect(user.failed_login_count).toBe(1);
    expect(usersService.setPassword).not.toHaveBeenCalled();
  });

  it.each([
    ['too short', 'Ab1'],
    ['no number', 'Only-letters-here'],
    ['no letter', '1234567890'],
    ['over 72 bytes', 'a1' + 'x'.repeat(71)],
  ])('refuses a weak password (%s) with the rule', async (_l, weak) => {
    const { change, usersService } = await setup();
    await expect(change(OLD, weak)).rejects.toThrow(
      new BadRequestException(PASSWORD_RULE_TEXT),
    );
    expect(usersService.setPassword).not.toHaveBeenCalled();
  });

  it('refuses the current password as the new one', async () => {
    const { change, usersService } = await setup();
    await expect(change(OLD, OLD)).rejects.toThrow(
      new ConflictException(SAME_PASSWORD),
    );
    expect(usersService.setPassword).not.toHaveBeenCalled();
  });

  it('"same as current" compares only the two typed values: never the stored password, and it adds no wrong try', async () => {
    // the module object the service calls through (its namespace import reads it at call time)
    const bcryptModule = jest.requireActual<typeof bcrypt>('bcrypt');
    const compare = jest.spyOn(bcryptModule, 'compare');
    try {
      const { change, user } = await setup({ failed_login_count: 2 });
      // a wrong current password typed as both: refused as "same" before the stored one is read
      await expect(change('Guess-pass-1', 'Guess-pass-1')).rejects.toThrow(
        new ConflictException(SAME_PASSWORD),
      );
      expect(compare).not.toHaveBeenCalled();
      expect(user.failed_login_count).toBe(2);
      // the spy does see the real check: a different new password goes on to the lockout gate
      await expect(change('Guess-pass-1', NEW)).rejects.toThrow(
        CURRENT_PASSWORD_WRONG,
      );
      expect(compare).toHaveBeenCalledTimes(1);
      expect(user.failed_login_count).toBe(3);
    } finally {
      compare.mockRestore();
    }
  });

  it('refuses when the two new passwords differ', async () => {
    const { change, usersService } = await setup();
    await expect(change(OLD, NEW, 'Brand-new-pass-3')).rejects.toThrow(
      new BadRequestException(PASSWORDS_DONT_MATCH),
    );
    expect(usersService.setPassword).not.toHaveBeenCalled();
  });

  it('5 wrong current passwords in a row lock the login for 15 minutes, audited; then even the right one is refused with the minutes left', async () => {
    const { change, user, audit, usersService } = await setup();
    for (let i = 0; i < 4; i++) {
      await expect(change(`Wrong-pass-${i}`, NEW)).rejects.toThrow(
        CURRENT_PASSWORD_WRONG,
      );
    }
    await expect(change('Wrong-pass-5', NEW)).rejects.toThrow(
      new BadRequestException(
        'Too many wrong passwords. Try again in 15 minutes.',
      ),
    );
    expect(user.locked_until).not.toBeNull();
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'System' }),
      expect.objectContaining({ action: 'Locked user after failed sign-ins' }),
    );
    // 10 minutes later: still locked, and the answer says how long is left
    user.locked_until = new Date(Date.now() + 5 * 60_000 - 1000);
    await expect(change(OLD, NEW)).rejects.toThrow(
      'Too many wrong passwords. Try again in 5 minutes.',
    );
    expect(usersService.setPassword).not.toHaveBeenCalled();
  });

  it('a correct current password resets the wrong-attempt count', async () => {
    const { change, user } = await setup();
    for (let i = 0; i < 3; i++) {
      await expect(change(`Wrong-pass-${i}`, NEW)).rejects.toThrow(
        CURRENT_PASSWORD_WRONG,
      );
    }
    expect(user.failed_login_count).toBe(3);
    await change(OLD, NEW);
    expect(user.failed_login_count).toBe(0);
    expect(user.locked_until).toBeNull();
  });

  it('a change saves a new hash, bumps the token version, ends every other session and keeps this one', async () => {
    const { change, usersService, sessions, sign } = await setup();
    const res = await change(OLD, NEW);
    const [id, hash, opts] = usersService.setPassword.mock.calls[0] as [
      number,
      string,
      object,
    ];
    expect(id).toBe(2);
    expect(await bcrypt.compare(NEW, hash)).toBe(true);
    expect(opts).toEqual({ bumpTokenVersion: true });
    expect(sessions.endAllForUser).toHaveBeenCalledWith(
      2,
      'password_changed',
      expect.any(Date),
      'here',
    );
    expect(sign).toHaveBeenLastCalledWith({
      sub: '2',
      role: 'Officer',
      tv: 4,
      sid: 'here',
    });
    expect(res.accessToken).toContain('"sid":"here"');
  });

  it('never puts a password or a hash in the audit, the logs or the answer', async () => {
    const { change, audit, user } = await setup();
    const oldHash = user.password_hash;
    await expect(change('Wrong-pass-0', NEW)).rejects.toThrow();
    await expect(change(OLD, 'weak')).rejects.toThrow();
    const res = await change(OLD, NEW);
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'Changed own password' }),
    );
    const seen = JSON.stringify([
      audit.record.mock.calls,
      logs.map((s): unknown => s.mock.calls),
      res,
    ]);
    for (const secret of [OLD, NEW, 'Wrong-pass-0', oldHash, '$2b$']) {
      expect(seen).not.toContain(secret);
    }
  });
});

describe('Profile — details and own email (GET/PATCH /auth/me)', () => {
  it('GET /auth/me adds the email and the HR NIC for factory staff', async () => {
    const { svc } = await setup({ email: 'me@example.com' });
    await expect(svc.me(2)).resolves.toMatchObject({
      name: 'S. Fernando',
      phone: '0771234568',
      role: 'Officer',
      factory: 'F',
      email: 'me@example.com',
      nic: '199012345678',
    });
  });

  it('adds an email: cleaned, saved, audited with before and after', async () => {
    const { svc, usersService, audit } = await setup();
    const res = await svc.updateOwnEmail(2, '  Me@Example.COM ');
    expect(usersService.setOwnEmail).toHaveBeenCalledWith(2, 'me@example.com');
    expect(res.email).toBe('me@example.com');
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ sub: 2, role: 'Officer' }),
      expect.objectContaining({
        action: 'Updated own email',
        before: { email: null },
        after: { email: 'me@example.com' },
      }),
    );
  });

  it('changes and clears an email', async () => {
    const { svc, usersService } = await setup({ email: 'old@example.com' });
    await svc.updateOwnEmail(2, 'new@example.com');
    await svc.updateOwnEmail(2, '');
    expect(usersService.setOwnEmail.mock.calls).toEqual([
      [2, 'new@example.com'],
      [2, null],
    ]);
  });

  it('the same email again writes nothing and audits nothing', async () => {
    const { svc, usersService, audit } = await setup({
      email: 'me@example.com',
    });
    await svc.updateOwnEmail(2, 'ME@example.com');
    expect(usersService.setOwnEmail).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('refuses an invalid email', async () => {
    const { svc, usersService } = await setup();
    for (const bad of [
      'not-an-email',
      'a@b',
      'x@y.lk ' + 'z',
      'a'.repeat(115) + '@x.com',
    ]) {
      await expect(svc.updateOwnEmail(2, bad)).rejects.toThrow(
        BadRequestException,
      );
    }
    expect(usersService.setOwnEmail).not.toHaveBeenCalled();
  });

  it('refuses an email another account uses, without saying whose', async () => {
    const { svc, usersService, audit } = await setup();
    const err = await svc
      .updateOwnEmail(2, 'TAKEN@example.com')
      .catch((e: unknown) => e);
    expect(err).toEqual(new ConflictException(EMAIL_TAKEN));
    expect(JSON.stringify(err)).not.toMatch(/7|taken@/);
    expect(usersService.setOwnEmail).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('a save racing another save for the same email gets the same neutral 409', async () => {
    const { svc, usersService } = await setup();
    // the real UsersService.setOwnEmail turns the unique-index error into this
    usersService.setOwnEmail.mockRejectedValueOnce(
      new ConflictException(EMAIL_TAKEN),
    );
    await expect(svc.updateOwnEmail(2, 'free@example.com')).rejects.toThrow(
      EMAIL_TAKEN,
    );
  });

  it('only ever changes the signed-in user (the id comes from the token)', async () => {
    const { svc, usersService } = await setup();
    await svc.updateOwnEmail(2, 'me@example.com');
    expect(usersService.findById).toHaveBeenCalledWith(2);
    expect(usersService.setOwnEmail.mock.calls.every(([id]) => id === 2)).toBe(
      true,
    );
  });

  it('refuses users without a factory staff record (estate roles, platform admins)', async () => {
    const { svc, noStaff, usersService } = await setup({
      role: 'SUPER_ADMIN',
    });
    noStaff();
    await expect(svc.updateOwnEmail(2, 'me@example.com')).rejects.toThrow(
      ForbiddenException,
    );
    expect(usersService.setOwnEmail).not.toHaveBeenCalled();
  });

  it('refuses a save while a temporary password must still be changed', async () => {
    const { svc, usersService } = await setup({ must_change_password: true });
    await expect(svc.updateOwnEmail(2, 'me@example.com')).rejects.toThrow(
      'Change your temporary password to continue.',
    );
    expect(usersService.setOwnEmail).not.toHaveBeenCalled();
  });
});

describe('UsersService.setOwnEmail — the unique index race', () => {
  it('turns a 23505 on users_email_lower_key into the neutral 409', async () => {
    const update = jest.fn().mockRejectedValue(
      Object.assign(new QueryFailedError('UPDATE', [], new Error('dup')), {
        driverError: { code: '23505' },
      }),
    );
    const svc = new UsersService(
      { update } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    await expect(svc.setOwnEmail(2, 'x@example.com')).rejects.toThrow(
      new ConflictException(EMAIL_TAKEN),
    );
  });
});

describe('PATCH /auth/me — the user comes from the token, never the body', () => {
  it('the whitelist drops a user id or any other field, and the controller passes the token subject', async () => {
    const body = (await new ValidationPipe({ whitelist: true }).transform(
      { email: 'me@example.com', userId: 7, id: 7, name: 'Someone else' },
      { type: 'body', metatype: UpdateProfileDto },
    )) as UpdateProfileDto;
    expect(body).toEqual({ email: 'me@example.com' });
    const updateOwnEmail = jest.fn().mockResolvedValue({});
    const ctl = new AuthController({ updateOwnEmail } as never);
    await ctl.updateMe(body, { user: { sub: '2' } } as never);
    expect(updateOwnEmail).toHaveBeenCalledWith(2, 'me@example.com');
  });
});
