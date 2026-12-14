import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  randomBytes,
  randomInt,
  createHmac,
  timingSafeEqual,
} from 'node:crypto';
import * as bcrypt from 'bcrypt';
import { AgentDirectoryService } from '../dispatch/agent-directory.service';
import { normalizeNic } from '../employees/advance-schedule';
import type { DbRole, User } from '../users/user.entity';
import { UsersService } from '../users/users.service';
import { RedisService } from '../redis/redis.service';
import {
  COLLECTION_AGENT_ACCOUNT_SUSPENDED_MESSAGE,
  ESTATE_ACCOUNT_SUSPENDED_MESSAGE,
} from './auth-messages';

export const PASSWORD_RESET_OTP_TTL_SECONDS = 5 * 60;
export const PASSWORD_RESET_RESEND_COOLDOWN_SECONDS = 60;
export const PASSWORD_RESET_MAX_ATTEMPTS = 5;
export const PASSWORD_RESET_GRANT_TTL_SECONDS = 10 * 60;
export const PASSWORD_RESET_REQUEST_MESSAGE =
  'If an eligible account exists, password reset instructions will be available shortly.';
export const PASSWORD_RESET_INVALID_DETAILS_MESSAGE =
  'The NIC number or mobile number is incorrect.';

export const ISSUE_PASSWORD_RESET_OTP_SCRIPT = `
if redis.call('EXISTS', KEYS[3]) == 1 then
  return 0
end
redis.call('SET', KEYS[1], ARGV[1], 'EX', tonumber(ARGV[2]))
redis.call('SET', KEYS[2], '0', 'EX', tonumber(ARGV[2]))
redis.call('SET', KEYS[3], '1', 'EX', tonumber(ARGV[3]))
redis.call('DEL', KEYS[4])
return 1
`;

export const VERIFY_PASSWORD_RESET_OTP_SCRIPT = `
local stored = redis.call('GET', KEYS[1])
if not stored or stored ~= ARGV[1] then
  return -1
end
local maxAttempts = tonumber(ARGV[4])
local attempts = tonumber(redis.call('GET', KEYS[2]) or '0')
if attempts >= maxAttempts then
  redis.call('DEL', KEYS[1], KEYS[2])
  return -2
end
if ARGV[2] == '1' then
  redis.call('SET', KEYS[3], ARGV[3], 'EX', tonumber(ARGV[6]))
  redis.call('DEL', KEYS[1], KEYS[2])
  return 1
end
attempts = redis.call('INCR', KEYS[2])
if attempts == 1 then
  redis.call('EXPIRE', KEYS[2], tonumber(ARGV[5]))
end
if attempts >= maxAttempts then
  redis.call('DEL', KEYS[1], KEYS[2])
  return -2
end
return 0
`;

export const CONSUME_PASSWORD_RESET_GRANT_SCRIPT = `
local stored = redis.call('GET', KEYS[1])
if not stored or stored ~= ARGV[1] then
  return 0
end
redis.call('DEL', KEYS[1])
return 1
`;

const PASSWORD_RESET_ROLES: readonly DbRole[] = [
  'estate_owner',
  'estate_manager',
  'collection_agent',
];

interface PasswordResetKeys {
  otp: string;
  attempts: string;
  resend: string;
  grant: string;
}

@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);
  private readonly hmacSecret: string;

  constructor(
    private readonly redisService: RedisService,
    private readonly usersService: UsersService,
    private readonly agentDirectory: AgentDirectoryService,
    private readonly config: ConfigService,
  ) {
    this.hmacSecret = this.config.getOrThrow<string>('JWT_SECRET');
  }

  async requestOtp(
    phone: string,
    nic: string,
  ): Promise<{ accepted: true; message: string }> {
    const user = await this.findUserByPhoneAndNic(phone, nic);
    if (!user) {
      throw new BadRequestException(PASSWORD_RESET_INVALID_DETAILS_MESSAGE);
    }
    if (user.status === 'suspended') {
      const message =
        user.role === 'collection_agent'
          ? COLLECTION_AGENT_ACCOUNT_SUSPENDED_MESSAGE
          : ESTATE_ACCOUNT_SUSPENDED_MESSAGE;
      throw new UnauthorizedException(message);
    }
    if (user.status !== 'active') {
      throw new BadRequestException(PASSWORD_RESET_INVALID_DETAILS_MESSAGE);
    }

    const fingerprint = this.phoneFingerprint(phone);
    const keys = this.keys(fingerprint);
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const codeDigest = this.digest('otp', `${fingerprint}:${code}`);
    const issued = Number(
      await this.redisCall('issue OTP', () =>
        this.redisService.client.eval(
          ISSUE_PASSWORD_RESET_OTP_SCRIPT,
          4,
          keys.otp,
          keys.attempts,
          keys.resend,
          keys.grant,
          codeDigest,
          PASSWORD_RESET_OTP_TTL_SECONDS,
          PASSWORD_RESET_RESEND_COOLDOWN_SECONDS,
        ),
      ),
    );

    if (issued === 1 && this.config.get<string>('NODE_ENV') === 'development') {
      this.logger.debug(`Development password reset OTP: ${code}`);
    }

    return { accepted: true, message: PASSWORD_RESET_REQUEST_MESSAGE };
  }

  async verifyOtp(
    phone: string,
    code: string,
  ): Promise<{ resetToken: string; expiresInSeconds: number }> {
    if (!/^\d{6}$/.test(code)) throw this.invalidCode();

    const fingerprint = this.phoneFingerprint(phone);
    const keys = this.keys(fingerprint);
    const [user, storedDigest] = await Promise.all([
      this.findEligibleUserByPhone(phone),
      this.redisCall('read OTP', () => this.redisService.client.get(keys.otp)),
    ]);
    if (!user) throw this.invalidCode();
    if (!storedDigest || !/^[a-f0-9]{64}$/.test(storedDigest)) {
      throw this.invalidCode();
    }

    const codeDigest = this.digest('otp', `${fingerprint}:${code}`);
    const codeMatches = this.safeHexEqual(storedDigest, codeDigest);
    const resetToken = codeMatches
      ? randomBytes(32).toString('base64url')
      : null;
    const grantDigest = resetToken
      ? this.digest('grant', `${fingerprint}:${resetToken}`)
      : null;
    const grantValue =
      resetToken && grantDigest ? `${user.id}:${grantDigest}` : '';

    const result = Number(
      await this.redisCall('verify OTP', () =>
        this.redisService.client.eval(
          VERIFY_PASSWORD_RESET_OTP_SCRIPT,
          3,
          keys.otp,
          keys.attempts,
          keys.grant,
          storedDigest,
          codeMatches ? 1 : 0,
          grantValue,
          PASSWORD_RESET_MAX_ATTEMPTS,
          PASSWORD_RESET_OTP_TTL_SECONDS,
          PASSWORD_RESET_GRANT_TTL_SECONDS,
        ),
      ),
    );

    if (result !== 1 || !resetToken) throw this.invalidCode();
    return {
      resetToken,
      expiresInSeconds: PASSWORD_RESET_GRANT_TTL_SECONDS,
    };
  }

  async confirmPasswordReset(
    phone: string,
    resetToken: string,
    newPassword: string,
  ): Promise<{ ok: true }> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(resetToken)) {
      throw this.invalidGrant();
    }

    const fingerprint = this.phoneFingerprint(phone);
    const grantKey = this.keys(fingerprint).grant;
    const storedGrant = await this.redisCall('read reset grant', () =>
      this.redisService.client.get(grantKey),
    );
    if (!storedGrant) throw this.invalidGrant();

    const match = /^([1-9]\d*):([a-f0-9]{64})$/.exec(storedGrant);
    if (!match) throw this.invalidGrant();

    const userId = Number(match[1]);
    const expectedDigest = this.digest('grant', `${fingerprint}:${resetToken}`);
    if (
      !Number.isSafeInteger(userId) ||
      !this.safeHexEqual(match[2], expectedDigest)
    ) {
      throw this.invalidGrant();
    }

    const user = await this.usersService.findById(userId);
    if (!(await this.isEligibleUser(user))) throw this.invalidGrant();

    const passwordHash = await bcrypt.hash(newPassword, 10);
    const consumed = Number(
      await this.redisCall('consume reset grant', () =>
        this.redisService.client.eval(
          CONSUME_PASSWORD_RESET_GRANT_SCRIPT,
          1,
          grantKey,
          storedGrant,
        ),
      ),
    );
    if (consumed !== 1) throw this.invalidGrant();

    await this.usersService.setPassword(userId, passwordHash, {
      bumpTokenVersion: true,
      clearLoginFailures: true,
      requireActive: true,
      allowedRoles: PASSWORD_RESET_ROLES,
    });

    return { ok: true };
  }

  private async findUserByPhoneAndNic(
    phone: string,
    nic: string,
  ): Promise<User | null> {
    const user = await this.usersService.findByPhone(phone);
    const submittedNic = normalizeNic(nic);
    if (!user || !submittedNic) return null;

    const storedNic =
      user.role === 'collection_agent'
        ? await this.agentDirectory.passwordResetNicByUserId(user.id)
        : await this.usersService.getPasswordResetNic(user.id, user.role);
    if (normalizeNic(storedNic) !== submittedNic) return null;

    if (user.status === 'suspended') return user;

    return (await this.hasEligibleProfile(user)) ? user : null;
  }

  private async findEligibleUserByPhone(phone: string): Promise<User | null> {
    const user = await this.usersService.findByPhone(phone);
    return (await this.isEligibleUser(user)) ? user : null;
  }

  private async isEligibleUser(user: User | null): Promise<boolean> {
    if (!user || user.status !== 'active') return false;

    return this.hasEligibleProfile(user);
  }

  private async hasEligibleProfile(user: User): Promise<boolean> {
    switch (user.role) {
      case 'estate_owner':
        return Boolean(await this.usersService.getEstateOwnerProfile(user.id));
      case 'estate_manager':
        return Boolean(
          await this.usersService.getEstateManagerProfile(user.id),
        );
      case 'collection_agent': {
        const [agent, role] = await Promise.all([
          this.agentDirectory.byUserId(user.id),
          this.agentDirectory.roleByUserId(user.id),
        ]);
        return Boolean(agent && role);
      }
      default:
        return false;
    }
  }

  private phoneFingerprint(phone: string): string {
    return this.digest('phone', phone);
  }

  private digest(purpose: string, value: string): string {
    return createHmac('sha256', this.hmacSecret)
      .update(`password-reset:v1:${purpose}\0${value}`)
      .digest('hex');
  }

  private safeHexEqual(left: string, right: string): boolean {
    if (!/^[a-f0-9]{64}$/.test(left) || !/^[a-f0-9]{64}$/.test(right)) {
      return false;
    }
    return timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'));
  }

  private keys(fingerprint: string): PasswordResetKeys {
    const prefix = `auth:password-reset:v1`;
    return {
      otp: `${prefix}:otp:${fingerprint}`,
      attempts: `${prefix}:attempts:${fingerprint}`,
      resend: `${prefix}:resend:${fingerprint}`,
      grant: `${prefix}:grant:${fingerprint}`,
    };
  }

  private async redisCall<T>(
    operation: string,
    command: () => Promise<T>,
  ): Promise<T> {
    try {
      return await command();
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Redis ${operation} failed during password reset: ${detail}`,
      );
      throw new ServiceUnavailableException(
        'Password reset is temporarily unavailable. Please try again later.',
      );
    }
  }

  private invalidCode(): UnauthorizedException {
    return new UnauthorizedException('The code is invalid or has expired.');
  }

  private invalidGrant(): UnauthorizedException {
    return new UnauthorizedException(
      'The reset token is invalid or has expired.',
    );
  }
}
