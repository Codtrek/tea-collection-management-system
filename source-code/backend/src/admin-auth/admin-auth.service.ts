import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import { In, Repository } from 'typeorm';
import { User } from '../users/user.entity';
import { AdminPasswordHistoryEntity } from './admin-password-history.entity';
import {
  ADMIN_AUTH_AUDIENCE,
  ADMIN_ROLES,
  ADMIN_SESSION_SCOPE,
  PASSWORD_CHANGE_ONLY_SCOPE,
  type AdminRole,
} from './admin-auth.constants';
import { AdminAuditService } from './admin-audit.service';
import type { AdminPrincipal } from './admin-jwt.strategy';
import type { AdminLoginDto } from './dto/admin-login.dto';
import type { ChangeAdminPasswordDto } from './dto/change-admin-password.dto';
import { PwnedPasswordsService } from './pwned-passwords.service';

const INVALID_CREDENTIALS = 'Invalid email or password';
const TEMP_PASSWORD_EXPIRED = 'TEMP_PASSWORD_EXPIRED';
const TEMP_PASSWORD_REQUEST_MESSAGE =
  'If an eligible account exists, a temporary password renewal request has been sent to the Super Admin.';
const MAX_BCRYPT_BYTES = 72;
const BCRYPT_COST = 12;
const LOCK_THRESHOLD = 5;
const RESTRICTED_TOKEN_TTL_SECONDS = 10 * 60;
const ADMIN_DUMMY_HASH = bcrypt.hashSync(
  `missing-admin-account-${Math.random()}`,
  BCRYPT_COST,
);

export interface AdminRequestContext {
  ipAddress: string | null;
  userAgent: string | null;
}

export interface AdminCookieResult<T> {
  token: string;
  maxAgeMs: number;
  body: T;
}

export interface AdminProfile {
  id: number;
  name: string;
  email: string;
  phone: string;
  nic: string | null;
  role: AdminRole;
  status: 'ACTIVE';
}

export interface AdminLoginResponse {
  mustChangePassword: true;
  reason: 'INITIAL_OR_RESET' | 'PASSWORD_EXPIRED';
}

export interface AdminSessionResponse {
  mustChangePassword: false;
  user: AdminProfile;
  passwordExpiresAt?: string | null;
}

function configuredInteger(
  config: ConfigService,
  key: string,
  fallback: number,
  minimum: number,
  maximum = Number.MAX_SAFE_INTEGER,
): number {
  const raw = config.get<string>(key);
  const value = raw === undefined ? fallback : Number(raw);
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${key} must be an integer from ${minimum} to ${maximum}.`);
  }
  return value;
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

function assertPasswordLength(password: string): void {
  if (Buffer.byteLength(password, 'utf8') > MAX_BCRYPT_BYTES) {
    throw new BadRequestException(
      "Passwords must not exceed bcrypt's 72-byte limit.",
    );
  }
}

function validateNewPassword(password: string): void {
  assertPasswordLength(password);
  if (Array.from(password).length < 12) {
    throw new BadRequestException(
      'The new password must be at least 12 characters.',
    );
  }
  if (
    !/\p{Ll}/u.test(password) ||
    !/\p{Lu}/u.test(password) ||
    !/\p{N}/u.test(password) ||
    !/[\p{P}\p{S}]/u.test(password)
  ) {
    throw new BadRequestException(
      'The new password must include a lowercase letter, uppercase letter, number, and symbol.',
    );
  }
}

@Injectable()
export class AdminAuthService {
  private readonly passwordMaxAgeDays: number;
  private readonly sessionTtlMinutes: number;

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly audit: AdminAuditService,
    private readonly pwnedPasswords: PwnedPasswordsService,
  ) {
    this.passwordMaxAgeDays = configuredInteger(
      config,
      'ADMIN_PASSWORD_MAX_AGE_DAYS',
      90,
      1,
    );
    this.sessionTtlMinutes = configuredInteger(
      config,
      'ADMIN_SESSION_TTL_MINUTES',
      15,
      15,
      60,
    );
  }

  async login(
    dto: AdminLoginDto,
    context: AdminRequestContext,
  ): Promise<AdminCookieResult<AdminLoginResponse | AdminSessionResponse>> {
    const email = dto.email.trim();
    if (Buffer.byteLength(dto.password, 'utf8') > MAX_BCRYPT_BYTES) {
      await this.audit.log({
        actorUserId: null,
        action: 'LOGIN_FAILED',
        targetType: 'user',
        ...context,
        metadata: { reason: 'password_too_long' },
      });
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    const user = await this.users
      .createQueryBuilder('user')
      .where('LOWER(user.email) = LOWER(:email)', { email })
      .andWhere('user.role IN (:...roles)', { roles: [...ADMIN_ROLES] })
      .getOne();

    if (!user || user.status !== 'ACTIVE') {
      await bcrypt.compare(dto.password, ADMIN_DUMMY_HASH);
      await this.audit.log({
        actorUserId: user?.id ?? null,
        action: 'LOGIN_FAILED',
        targetType: 'user',
        targetId: user ? String(user.id) : null,
        ...context,
        metadata: { reason: 'invalid_credentials' },
      });
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    const now = new Date();
    if (
      user.locked_until &&
      new Date(user.locked_until).getTime() > now.getTime()
    ) {
      await this.audit.log({
        actorUserId: user.id,
        action: 'LOGIN_FAILED',
        targetType: 'user',
        targetId: String(user.id),
        ...context,
        metadata: { reason: 'account_locked' },
      });
      throw new HttpException(
        'Too many login attempts. Please try again later.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    if (!(await bcrypt.compare(dto.password, user.password_hash))) {
      await this.users.query(
        `UPDATE users
            SET failed_login_count = failed_login_count + 1,
                locked_until = CASE
                  WHEN failed_login_count + 1 >= $2
                    THEN NOW() + INTERVAL '15 minutes'
                  ELSE locked_until
                END
          WHERE id = $1`,
        [user.id, LOCK_THRESHOLD],
      );
      await this.audit.log({
        actorUserId: user.id,
        action: 'LOGIN_FAILED',
        targetType: 'user',
        targetId: String(user.id),
        ...context,
        metadata: { reason: 'invalid_credentials' },
      });
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    if (
      user.must_change_password &&
      user.temp_password_expires_at &&
      new Date(user.temp_password_expires_at).getTime() <= now.getTime()
    ) {
      await this.audit.log({
        actorUserId: user.id,
        action: 'LOGIN_FAILED',
        targetType: 'user',
        targetId: String(user.id),
        ...context,
        metadata: { reason: 'temporary_password_expired' },
      });
      throw new ForbiddenException({
        statusCode: 403,
        code: TEMP_PASSWORD_EXPIRED,
        message: 'The temporary password has expired.',
      });
    }

    await this.users.update(user.id, {
      failed_login_count: 0,
      locked_until: null,
      last_login_at: now,
    });
    await this.audit.log({
      actorUserId: user.id,
      action: 'LOGIN_SUCCESS',
      targetType: 'user',
      targetId: String(user.id),
      ...context,
    });

    const passwordChangedAt = user.password_changed_at
      ? new Date(user.password_changed_at)
      : null;
    const passwordExpired =
      !passwordChangedAt ||
      now.getTime() - passwordChangedAt.getTime() >=
        this.passwordMaxAgeDays * 24 * 60 * 60 * 1000;
    const mustChangePassword = user.must_change_password || passwordExpired;

    if (mustChangePassword) {
      const token = await this.issueToken(
        user,
        PASSWORD_CHANGE_ONLY_SCOPE,
        RESTRICTED_TOKEN_TTL_SECONDS,
      );
      return {
        token,
        maxAgeMs: RESTRICTED_TOKEN_TTL_SECONDS * 1000,
        body: {
          mustChangePassword: true,
          reason: user.must_change_password
            ? 'INITIAL_OR_RESET'
            : 'PASSWORD_EXPIRED',
        },
      };
    }

    const token = await this.issueToken(
      user,
      ADMIN_SESSION_SCOPE,
      this.sessionTtlMinutes * 60,
    );
    return {
      token,
      maxAgeMs: this.sessionTtlMinutes * 60 * 1000,
      body: { mustChangePassword: false, user: this.profile(user) },
    };
  }

  async changePassword(
    actor: AdminPrincipal,
    dto: ChangeAdminPasswordDto,
    context: AdminRequestContext,
  ): Promise<AdminCookieResult<AdminSessionResponse>> {
    assertPasswordLength(dto.currentPassword);
    validateNewPassword(dto.newPassword);
    await this.pwnedPasswords.assertNotPwned(dto.newPassword);

    const user = await this.users.manager.transaction(async (manager) => {
      const current = await manager.findOne(User, {
        where: { id: actor.userId },
        lock: { mode: 'pessimistic_write' },
      });
      if (
        !current ||
        current.status !== 'ACTIVE' ||
        !ADMIN_ROLES.includes(current.role as AdminRole)
      ) {
        throw new UnauthorizedException();
      }
      if (!(await bcrypt.compare(dto.currentPassword, current.password_hash))) {
        throw new UnauthorizedException('The current password is incorrect.');
      }
      const history = await manager
        .getRepository(AdminPasswordHistoryEntity)
        .find({
          where: { user: { id: current.id } },
          order: { createdAt: 'DESC', id: 'DESC' },
          take: 5,
        });
      const previousHashes = [
        current.password_hash,
        ...history.map((entry) => entry.passwordHash),
      ];
      for (const previousHash of previousHashes) {
        if (await bcrypt.compare(dto.newPassword, previousHash)) {
          throw new BadRequestException(
            'Please choose a password you have not used recently.',
          );
        }
      }

      const now = new Date();
      const tokenVersion = current.token_version + 1;
      const passwordHash = await bcrypt.hash(dto.newPassword, BCRYPT_COST);
      await manager.getRepository(AdminPasswordHistoryEntity).insert({
        user: { id: current.id },
        passwordHash: current.password_hash,
      });
      await manager.query(
        `DELETE FROM admin_password_history
          WHERE user_id = $1
            AND id NOT IN (
              SELECT id FROM admin_password_history
              WHERE user_id = $1
              ORDER BY created_at DESC, id DESC
              LIMIT 5
            )`,
        [current.id],
      );
      await manager.update(User, current.id, {
        password_hash: passwordHash,
        password_changed_at: now,
        must_change_password: false,
        temp_password_expires_at: null,
        temp_password_requested_at: null,
        token_version: tokenVersion,
        failed_login_count: 0,
        locked_until: null,
      });
      await this.audit.log(
        {
          actorUserId: current.id,
          action: 'CHANGE_PASSWORD',
          targetType: 'user',
          targetId: String(current.id),
          ...context,
        },
        manager,
      );

      return {
        ...current,
        password_changed_at: now,
        must_change_password: false,
        temp_password_expires_at: null,
        temp_password_requested_at: null,
        token_version: tokenVersion,
      };
    });

    const token = await this.issueToken(
      user,
      ADMIN_SESSION_SCOPE,
      this.sessionTtlMinutes * 60,
    );
    return {
      token,
      maxAgeMs: this.sessionTtlMinutes * 60 * 1000,
      body: {
        mustChangePassword: false,
        user: this.profile(user),
        passwordExpiresAt: addDays(
          new Date(user.password_changed_at),
          this.passwordMaxAgeDays,
        ).toISOString(),
      },
    };
  }

  async requestTempPassword(
    email: string,
    context: AdminRequestContext,
  ): Promise<{ message: string }> {
    await this.users.manager.transaction(async (manager) => {
      const user = await manager
        .createQueryBuilder(User, 'user')
        .setLock('pessimistic_write')
        .where('LOWER(user.email) = LOWER(:email)', { email: email.trim() })
        .andWhere('user.role = :role', { role: 'PLATFORM_ADMIN' })
        .andWhere('user.status = :status', { status: 'ACTIVE' })
        .andWhere('user.must_change_password = true')
        .getOne();
      if (!user) return;

      await manager.update(User, user.id, {
        temp_password_requested_at: new Date(),
      });
      await this.audit.log(
        {
          actorUserId: user.id,
          action: 'REQUEST_TEMP_PASSWORD',
          targetType: 'user',
          targetId: String(user.id),
          ...context,
        },
        manager,
      );
    });
    return { message: TEMP_PASSWORD_REQUEST_MESSAGE };
  }

  async me(actor: AdminPrincipal): Promise<AdminSessionResponse> {
    const user = await this.users.findOne({
      where: {
        id: actor.userId,
        status: 'ACTIVE',
        role: In([...ADMIN_ROLES]),
      },
    });
    if (!user) throw new UnauthorizedException();

    const passwordExpiresAt = user.password_changed_at
      ? addDays(
          new Date(user.password_changed_at),
          this.passwordMaxAgeDays,
        ).toISOString()
      : null;
    return {
      mustChangePassword: false,
      user: this.profile(user),
      passwordExpiresAt,
    };
  }

  async logout(
    actor: AdminPrincipal,
    context: AdminRequestContext,
  ): Promise<void> {
    await this.audit.log({
      actorUserId: actor.userId,
      action: 'LOGOUT',
      targetType: 'user',
      targetId: String(actor.userId),
      ...context,
    });
  }

  private profile(user: User): AdminProfile {
    return {
      id: user.id,
      name: user.name,
      email: user.email ?? '',
      phone: user.phone,
      nic: user.nic,
      role: user.role as AdminRole,
      status: 'ACTIVE',
    };
  }

  private issueToken(
    user: User,
    scope: typeof ADMIN_SESSION_SCOPE | typeof PASSWORD_CHANGE_ONLY_SCOPE,
    expiresIn: number,
  ): Promise<string> {
    return this.jwt.signAsync(
      {
        sub: String(user.id),
        aud: ADMIN_AUTH_AUDIENCE,
        scope,
        ...(scope === ADMIN_SESSION_SCOPE
          ? { role: user.role as AdminRole }
          : {}),
        tokenVersion: user.token_version,
      },
      { expiresIn },
    );
  }
}
