import {
  BadRequestException,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import type { AgentDirectoryService } from '../dispatch/agent-directory.service';
import type { RedisService } from '../redis/redis.service';
import type { User } from '../users/user.entity';
import type { UsersService } from '../users/users.service';
import {
  CONSUME_PASSWORD_RESET_GRANT_SCRIPT,
  ISSUE_PASSWORD_RESET_OTP_SCRIPT,
  PASSWORD_RESET_GRANT_TTL_SECONDS,
  PASSWORD_RESET_MAX_ATTEMPTS,
  PASSWORD_RESET_OTP_TTL_SECONDS,
  PASSWORD_RESET_INVALID_DETAILS_MESSAGE,
  PASSWORD_RESET_REQUEST_MESSAGE,
  PASSWORD_RESET_RESEND_COOLDOWN_SECONDS,
  PasswordResetService,
  VERIFY_PASSWORD_RESET_OTP_SCRIPT,
} from './password-reset.service';
import {
  COLLECTION_AGENT_ACCOUNT_SUSPENDED_MESSAGE,
  ESTATE_ACCOUNT_SUSPENDED_MESSAGE,
} from './auth-messages';

type StoredValue = { value: string; expiresAt: number };

const TEST_PHONE = '0777000021';
const TEST_NIC = '199001234567';
const DIFFERENT_NIC = '199001234568';

class FakeRedis {
  readonly values = new Map<string, StoredValue>();

  readonly ping = jest.fn().mockResolvedValue('PONG');

  readonly get = jest.fn((key: string) => Promise.resolve(this.read(key)));

  readonly eval = jest.fn(
    (
      script: string,
      numberOfKeys: number,
      ...args: Array<string | number>
    ): Promise<number> =>
      Promise.resolve(this.evaluate(script, numberOfKeys, args)),
  );

  private evaluate(
    script: string,
    numberOfKeys: number,
    args: Array<string | number>,
  ): number {
    if (script === ISSUE_PASSWORD_RESET_OTP_SCRIPT) {
      const [otpKey, attemptsKey, resendKey, grantKey] = args
        .slice(0, numberOfKeys)
        .map(String);
      if (this.read(resendKey)) return 0;
      this.write(otpKey, String(args[4]), Number(args[5]));
      this.write(attemptsKey, '0', Number(args[5]));
      this.write(resendKey, '1', Number(args[6]));
      this.values.delete(grantKey);
      return 1;
    }

    if (script === VERIFY_PASSWORD_RESET_OTP_SCRIPT) {
      const [otpKey, attemptsKey, grantKey] = args
        .slice(0, numberOfKeys)
        .map(String);
      if (this.read(otpKey) !== String(args[3])) return -1;

      const attempts = Number(this.read(attemptsKey) ?? 0);
      const maximum = Number(args[6]);
      if (attempts >= maximum) {
        this.values.delete(otpKey);
        this.values.delete(attemptsKey);
        return -2;
      }

      if (String(args[4]) === '1') {
        this.write(grantKey, String(args[5]), Number(args[8]));
        this.values.delete(otpKey);
        this.values.delete(attemptsKey);
        return 1;
      }

      const nextAttempts = attempts + 1;
      if (nextAttempts >= maximum) {
        this.values.delete(otpKey);
        this.values.delete(attemptsKey);
        return -2;
      }
      const existing = this.values.get(attemptsKey);
      this.values.set(attemptsKey, {
        value: String(nextAttempts),
        expiresAt: existing?.expiresAt ?? Date.now() + Number(args[7]) * 1000,
      });
      return 0;
    }

    if (script === CONSUME_PASSWORD_RESET_GRANT_SCRIPT) {
      const [grantKey] = args.slice(0, numberOfKeys).map(String);
      if (this.read(grantKey) !== String(args[1])) return 0;
      this.values.delete(grantKey);
      return 1;
    }

    throw new Error('Unexpected Redis script.');
  }

  read(key: string): string | null {
    const stored = this.values.get(key);
    if (!stored) return null;
    if (stored.expiresAt <= Date.now()) {
      this.values.delete(key);
      return null;
    }
    return stored.value;
  }

  ttl(key: string): number | null {
    const stored = this.values.get(key);
    if (!stored || this.read(key) === null) return null;
    return Math.ceil((stored.expiresAt - Date.now()) / 1000);
  }

  private write(key: string, value: string, ttlSeconds: number): void {
    this.values.set(key, {
      value,
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
  }
}

function harness(
  options: {
    role?: User['role'];
    status?: User['status'];
    nic?: string | null;
    profileNic?: string | null;
    agentNic?: string | null;
    nodeEnv?: string;
    userExists?: boolean;
  } = {},
) {
  const user = {
    id: 21,
    name: 'Mobile User',
    phone: '0777000021',
    nic: options.nic === undefined ? null : options.nic,
    role: options.role ?? 'estate_owner',
    status: options.status ?? 'active',
    token_version: 4,
  } as User;
  const usersService = {
    findByPhone: jest
      .fn()
      .mockResolvedValue(options.userExists === false ? null : user),
    findById: jest.fn().mockResolvedValue(user),
    getEstateOwnerProfile: jest
      .fn()
      .mockResolvedValue({ name: user.name, estate: 'Green Valley Estate' }),
    getEstateManagerProfile: jest
      .fn()
      .mockResolvedValue({ name: user.name, estate: 'Green Valley Estate' }),
    getPasswordResetNic: jest
      .fn()
      .mockResolvedValue(
        options.profileNic === undefined ? TEST_NIC : options.profileNic,
      ),
    setPassword: jest.fn().mockResolvedValue(5),
  };
  const agentDirectory = {
    byUserId: jest.fn().mockResolvedValue({ agentId: 6 }),
    roleByUserId: jest.fn().mockResolvedValue('Tea Collecting Agent'),
    nicByUserId: jest
      .fn()
      .mockResolvedValue(
        options.agentNic === undefined ? TEST_NIC : options.agentNic,
      ),
    passwordResetNicByUserId: jest
      .fn()
      .mockResolvedValue(
        options.agentNic === undefined ? TEST_NIC : options.agentNic,
      ),
  };
  const redis = new FakeRedis();
  const config = {
    getOrThrow: jest.fn().mockReturnValue('test-jwt-secret'),
    get: jest.fn((key: string) =>
      key === 'NODE_ENV' ? (options.nodeEnv ?? 'development') : undefined,
    ),
  };
  const service = new PasswordResetService(
    { client: redis } as unknown as RedisService,
    usersService as unknown as UsersService,
    agentDirectory as unknown as AgentDirectoryService,
    config as unknown as ConfigService,
  );

  return { service, usersService, agentDirectory, redis, user };
}

let debugSpy: jest.SpyInstance;

function developmentCode(): string {
  const calls = debugSpy.mock.calls as unknown[][];
  const last = calls[calls.length - 1]?.[0];
  const match =
    typeof last === 'string'
      ? /Development password reset OTP: (\d{6})/.exec(last)
      : null;
  if (!match) throw new Error('Development OTP was not logged.');
  return match[1];
}

function wrongCode(correct: string): string {
  return correct === '000000' ? '000001' : '000000';
}

describe('PasswordResetService', () => {
  beforeEach(() => {
    debugSpy = jest
      .spyOn(Logger.prototype, 'debug')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it.each(['estate_owner', 'estate_manager', 'collection_agent'] as const)(
    'allows an active %s account based on its database identity',
    async (role) => {
      const { service, usersService, agentDirectory, redis } = harness({
        role,
      });

      const result = await service.requestOtp(TEST_PHONE, TEST_NIC);

      expect(result).toEqual({
        accepted: true,
        message: PASSWORD_RESET_REQUEST_MESSAGE,
      });
      expect(usersService.findByPhone).toHaveBeenCalledWith('0777000021');
      expect(redis.eval).toHaveBeenCalledWith(
        ISSUE_PASSWORD_RESET_OTP_SCRIPT,
        4,
        expect.stringContaining(':otp:'),
        expect.stringContaining(':attempts:'),
        expect.stringContaining(':resend:'),
        expect.stringContaining(':grant:'),
        expect.any(String),
        PASSWORD_RESET_OTP_TTL_SECONDS,
        PASSWORD_RESET_RESEND_COOLDOWN_SECONDS,
      );
      if (role === 'collection_agent') {
        expect(agentDirectory.byUserId).toHaveBeenCalledWith(21);
        expect(agentDirectory.roleByUserId).toHaveBeenCalledWith(21);
        expect(agentDirectory.passwordResetNicByUserId).toHaveBeenCalledWith(
          21,
        );
        expect(usersService.getPasswordResetNic).not.toHaveBeenCalled();
      } else {
        expect(usersService.getPasswordResetNic).toHaveBeenCalledWith(21, role);
      }
    },
  );

  it('returns the suspension message for an inactive agent employee with the correct NIC', async () => {
    const { service, agentDirectory, redis } = harness({
      role: 'collection_agent',
      status: 'suspended',
    });
    agentDirectory.byUserId.mockResolvedValue(null);
    agentDirectory.roleByUserId.mockResolvedValue(null);

    await expect(service.requestOtp(TEST_PHONE, TEST_NIC)).rejects.toThrow(
      new UnauthorizedException(COLLECTION_AGENT_ACCOUNT_SUSPENDED_MESSAGE),
    );

    expect(agentDirectory.passwordResetNicByUserId).toHaveBeenCalledWith(21);
    expect(agentDirectory.byUserId).not.toHaveBeenCalled();
    expect(agentDirectory.roleByUserId).not.toHaveBeenCalled();
    expect(redis.eval).not.toHaveBeenCalled();
    expect(redis.values.size).toBe(0);
  });

  it('returns the suspension message when a suspended agent employee has changed roles', async () => {
    const { service, agentDirectory, redis } = harness({
      role: 'collection_agent',
      status: 'suspended',
    });
    agentDirectory.byUserId.mockResolvedValue(null);
    agentDirectory.roleByUserId.mockResolvedValue(null);

    await expect(service.requestOtp(TEST_PHONE, TEST_NIC)).rejects.toThrow(
      new UnauthorizedException(COLLECTION_AGENT_ACCOUNT_SUSPENDED_MESSAGE),
    );

    expect(agentDirectory.passwordResetNicByUserId).toHaveBeenCalledWith(21);
    expect(agentDirectory.byUserId).not.toHaveBeenCalled();
    expect(agentDirectory.roleByUserId).not.toHaveBeenCalled();
    expect(redis.eval).not.toHaveBeenCalled();
    expect(redis.values.size).toBe(0);
  });

  it('keeps suspended agent NIC mismatches generic and does not issue an OTP', async () => {
    const { service, agentDirectory, redis } = harness({
      role: 'collection_agent',
      status: 'suspended',
    });
    agentDirectory.byUserId.mockResolvedValue(null);
    agentDirectory.roleByUserId.mockResolvedValue(null);

    await expect(service.requestOtp(TEST_PHONE, DIFFERENT_NIC)).rejects.toThrow(
      new BadRequestException(PASSWORD_RESET_INVALID_DETAILS_MESSAGE),
    );

    expect(agentDirectory.passwordResetNicByUserId).toHaveBeenCalledWith(21);
    expect(redis.eval).not.toHaveBeenCalled();
    expect(redis.values.size).toBe(0);
  });

  it.each([
    ['estate_owner', ESTATE_ACCOUNT_SUSPENDED_MESSAGE],
    ['estate_manager', ESTATE_ACCOUNT_SUSPENDED_MESSAGE],
    ['collection_agent', COLLECTION_AGENT_ACCOUNT_SUSPENDED_MESSAGE],
  ] as const)(
    'returns the matching login suspension message for a suspended %s with correct details',
    async (role, message) => {
      const { service, redis } = harness({ role, status: 'suspended' });

      await expect(service.requestOtp(TEST_PHONE, TEST_NIC)).rejects.toThrow(
        new UnauthorizedException(message),
      );

      expect(redis.eval).not.toHaveBeenCalled();
      expect(redis.values.size).toBe(0);
    },
  );

  it('uses the generic mismatch response when a suspended account has an incorrect NIC', async () => {
    const { service, redis } = harness({ status: 'suspended' });

    await expect(service.requestOtp(TEST_PHONE, DIFFERENT_NIC)).rejects.toThrow(
      new BadRequestException(PASSWORD_RESET_INVALID_DETAILS_MESSAGE),
    );

    expect(redis.eval).not.toHaveBeenCalled();
    expect(redis.values.size).toBe(0);
  });

  it('uses the exact stored phone string and returns a generic rejection for unknown or ineligible accounts', async () => {
    const unknown = harness({ userExists: false });
    const ineligible = harness({ role: 'factory_officer' });

    await expect(
      unknown.service.requestOtp(' 0777000021', TEST_NIC),
    ).rejects.toThrow(
      new BadRequestException(PASSWORD_RESET_INVALID_DETAILS_MESSAGE),
    );
    await expect(
      ineligible.service.requestOtp(TEST_PHONE, TEST_NIC),
    ).rejects.toThrow(
      new BadRequestException(PASSWORD_RESET_INVALID_DETAILS_MESSAGE),
    );

    expect(unknown.usersService.findByPhone).toHaveBeenCalledWith(
      ' 0777000021',
    );
    expect(unknown.redis.eval).not.toHaveBeenCalled();
    expect(ineligible.redis.eval).not.toHaveBeenCalled();
    expect(unknown.redis.values.size).toBe(0);
    expect(ineligible.redis.values.size).toBe(0);
  });

  it('does not issue an OTP when the NIC does not belong to the submitted phone', async () => {
    const { service, usersService, redis } = harness();

    await expect(service.requestOtp(TEST_PHONE, DIFFERENT_NIC)).rejects.toThrow(
      new BadRequestException(PASSWORD_RESET_INVALID_DETAILS_MESSAGE),
    );

    expect(usersService.findByPhone).toHaveBeenCalledWith(TEST_PHONE);
    expect(usersService.getPasswordResetNic).toHaveBeenCalledWith(
      21,
      'estate_owner',
    );
    expect(redis.eval.mock.calls).toHaveLength(0);
    expect(redis.values.size).toBe(0);
  });

  it.each([
    ['853202937V', '198532002937'],
    ['198532002937', ' 853202937v '],
  ])(
    'matches equivalent old/new NIC forms from the linked profile (%s vs %s)',
    async (profileNic, submittedNic) => {
      const { service, user, usersService, redis } = harness({
        nic: null,
        profileNic,
      });

      await service.requestOtp(TEST_PHONE, submittedNic);

      expect(usersService.getPasswordResetNic).toHaveBeenCalledWith(
        user.id,
        'estate_owner',
      );
      expect(redis.eval).toHaveBeenCalledWith(
        ISSUE_PASSWORD_RESET_OTP_SCRIPT,
        expect.any(Number),
        expect.any(String),
        expect.any(String),
        expect.any(String),
        expect.any(String),
        expect.any(String),
        PASSWORD_RESET_OTP_TTL_SECONDS,
        PASSWORD_RESET_RESEND_COOLDOWN_SECONDS,
      );
    },
  );

  it.each([
    ['incorrect mobile number', '0777000099', TEST_NIC],
    ['incorrect mobile number and NIC', '0777000099', DIFFERENT_NIC],
  ])('does not issue an OTP for an %s', async (_case, phone, nic) => {
    const { service, usersService, redis } = harness({ userExists: false });

    await expect(service.requestOtp(phone, nic)).rejects.toThrow(
      new BadRequestException(PASSWORD_RESET_INVALID_DETAILS_MESSAGE),
    );

    expect(usersService.findByPhone).toHaveBeenCalledWith(phone);
    expect(usersService.getPasswordResetNic).not.toHaveBeenCalled();
    expect(redis.eval).not.toHaveBeenCalled();
    expect(redis.values.size).toBe(0);
  });

  it('stores only an HMAC digest with five-minute OTP and 60-second resend expiries', async () => {
    const { service, redis } = harness();
    const response = await service.requestOtp(TEST_PHONE, TEST_NIC);
    const code = developmentCode();
    const otpEntry = [...redis.values.entries()].find(([key]) =>
      key.includes(':otp:'),
    );
    const attemptsEntry = [...redis.values.entries()].find(([key]) =>
      key.includes(':attempts:'),
    );
    const resendEntry = [...redis.values.entries()].find(([key]) =>
      key.includes(':resend:'),
    );

    expect(response).toEqual({
      accepted: true,
      message: PASSWORD_RESET_REQUEST_MESSAGE,
    });
    expect(JSON.stringify(response)).not.toContain(code);
    expect(otpEntry).toBeDefined();
    expect(otpEntry?.[0]).not.toContain('0777000021');
    expect(otpEntry?.[1].value).not.toBe(code);
    expect(redis.ttl(otpEntry![0])).toBe(PASSWORD_RESET_OTP_TTL_SECONDS);
    expect(redis.ttl(attemptsEntry![0])).toBe(PASSWORD_RESET_OTP_TTL_SECONDS);
    expect(redis.ttl(resendEntry![0])).toBe(
      PASSWORD_RESET_RESEND_COOLDOWN_SECONDS,
    );
  });

  it('does not log the OTP outside development mode', async () => {
    const { service } = harness({ nodeEnv: 'production' });

    await service.requestOtp(TEST_PHONE, TEST_NIC);

    expect(debugSpy).not.toHaveBeenCalled();
  });

  it('blocks resend attempts during the 60-second cooldown without changing the first OTP', async () => {
    const { service, redis } = harness();
    await service.requestOtp(TEST_PHONE, TEST_NIC);
    const firstCode = developmentCode();
    const otpKey = [...redis.values.keys()].find((key) =>
      key.includes(':otp:'),
    )!;
    const firstDigest = redis.read(otpKey);

    await expect(service.requestOtp(TEST_PHONE, TEST_NIC)).resolves.toEqual({
      accepted: true,
      message: PASSWORD_RESET_REQUEST_MESSAGE,
    });

    expect(redis.read(otpKey)).toBe(firstDigest);
    expect(debugSpy.mock.calls).toHaveLength(1);
    expect(firstDigest).not.toBe(firstCode);
  });

  it('rejects an OTP after its five-minute expiry', async () => {
    jest.useFakeTimers();
    const { service } = harness();
    await service.requestOtp(TEST_PHONE, TEST_NIC);
    const code = developmentCode();
    jest.advanceTimersByTime(PASSWORD_RESET_OTP_TTL_SECONDS * 1000 + 1);

    await expect(service.verifyOtp('0777000021', code)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('allows at most five incorrect OTP attempts and consumes the code on the fifth', async () => {
    const { service, redis } = harness();
    await service.requestOtp(TEST_PHONE, TEST_NIC);
    const code = developmentCode();

    for (let attempt = 0; attempt < PASSWORD_RESET_MAX_ATTEMPTS; attempt++) {
      await expect(
        service.verifyOtp('0777000021', wrongCode(code)),
      ).rejects.toThrow('The code is invalid or has expired.');
    }
    await expect(service.verifyOtp('0777000021', code)).rejects.toThrow(
      UnauthorizedException,
    );

    expect(redis.eval.mock.calls).toHaveLength(PASSWORD_RESET_MAX_ATTEMPTS + 1);
  });

  it('issues a short-lived reset token once and prevents OTP replay', async () => {
    const { service, redis } = harness();
    await service.requestOtp(TEST_PHONE, TEST_NIC);
    const code = developmentCode();

    const verified = await service.verifyOtp('0777000021', code);
    const grantKey = [...redis.values.keys()].find((key) =>
      key.includes(':grant:'),
    )!;

    expect(verified.resetToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(verified.expiresInSeconds).toBe(PASSWORD_RESET_GRANT_TTL_SECONDS);
    expect(redis.read(grantKey)).toMatch(/^21:[a-f0-9]{64}$/);
    expect(redis.read(grantKey)).not.toContain(verified.resetToken);
    expect(redis.ttl(grantKey)).toBe(PASSWORD_RESET_GRANT_TTL_SECONDS);
    await expect(service.verifyOtp('0777000021', code)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('rejects a reset token after its ten-minute expiry', async () => {
    jest.useFakeTimers();
    const { service, usersService } = harness();
    await service.requestOtp(TEST_PHONE, TEST_NIC);
    const { resetToken } = await service.verifyOtp(
      '0777000021',
      developmentCode(),
    );
    jest.advanceTimersByTime(PASSWORD_RESET_GRANT_TTL_SECONDS * 1000 + 1);

    await expect(
      service.confirmPasswordReset('0777000021', resetToken, 'new-password-1'),
    ).rejects.toThrow(UnauthorizedException);
    expect(usersService.setPassword).not.toHaveBeenCalled();
  });

  it('hashes the new password, clears lockout state, bumps sessions, and consumes the reset token once', async () => {
    const { service, usersService, redis } = harness();
    await service.requestOtp(TEST_PHONE, TEST_NIC);
    const { resetToken } = await service.verifyOtp(
      '0777000021',
      developmentCode(),
    );

    await expect(
      service.confirmPasswordReset('0777000021', resetToken, 'new-password-1'),
    ).resolves.toEqual({ ok: true });

    const [userId, passwordHash, options] = usersService.setPassword.mock
      .calls[0] as unknown as [
      number,
      string,
      {
        bumpTokenVersion: boolean;
        clearLoginFailures: boolean;
        requireActive: boolean;
        allowedRoles: string[];
      },
    ];
    expect(userId).toBe(21);
    expect(passwordHash).not.toContain('new-password-1');
    expect(await bcrypt.compare('new-password-1', passwordHash)).toBe(true);
    expect(options).toEqual({
      bumpTokenVersion: true,
      clearLoginFailures: true,
      requireActive: true,
      allowedRoles: ['estate_owner', 'estate_manager', 'collection_agent'],
    });
    await expect(
      service.confirmPasswordReset(
        '0777000021',
        resetToken,
        'another-password-2',
      ),
    ).rejects.toThrow(UnauthorizedException);
    expect(usersService.setPassword.mock.calls).toHaveLength(1);
    expect(
      [...redis.values.keys()].some((key) => key.includes(':grant:')),
    ).toBe(false);
  });

  it('fails closed and returns a service-unavailable error when Redis fails', async () => {
    const request = harness();
    request.redis.eval.mockRejectedValueOnce(new Error('redis down'));
    await expect(
      request.service.requestOtp(TEST_PHONE, TEST_NIC),
    ).rejects.toThrow(ServiceUnavailableException);

    const verification = harness();
    verification.redis.get.mockRejectedValueOnce(new Error('redis down'));
    await verification.service.requestOtp(TEST_PHONE, TEST_NIC);
    await expect(
      verification.service.verifyOtp('0777000021', developmentCode()),
    ).rejects.toThrow(ServiceUnavailableException);

    const confirmation = harness();
    confirmation.redis.get.mockRejectedValueOnce(new Error('redis down'));
    await expect(
      confirmation.service.confirmPasswordReset(
        '0777000021',
        'A'.repeat(43),
        'new-password-1',
      ),
    ).rejects.toThrow(ServiceUnavailableException);
    expect(confirmation.usersService.setPassword).not.toHaveBeenCalled();
  });
});
