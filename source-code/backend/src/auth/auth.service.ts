import {
  ConflictException,
  BadRequestException,
  ForbiddenException,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { RolePermissionEntity } from '../admin/role-permission.entity';
import {
  roleMapFromRows,
  type ModuleKey,
  type PermissionLevel,
} from '../admin/admin-map';
import { AuditService, SYSTEM_ACTOR } from '../audit/audit.service';
import type { DbRole, User } from '../users/user.entity';
import { UsersService } from '../users/users.service';
import { AgentDirectoryService } from '../dispatch/agent-directory.service';
import { signAgentToken } from './agent-session';
import type { JwtPayload } from './jwt-payload.interface';
import type { PlatformJwtPayload } from './jwt-payload.interface';
import type { RegisterEstateManagerDto } from './dto/register-estate-manager.dto';
import { toAppRole, toPortalRole, type AppRole } from './role-map';
import {
  COLLECTION_AGENT_ACCOUNT_SUSPENDED_MESSAGE,
  ESTATE_ACCOUNT_SUSPENDED_MESSAGE,
} from './auth-messages';
import { PortalSessionService } from './portal-session.service';
import {
  DEFAULT_SECURITY_SETTINGS,
  SecuritySettingsService,
  type SecuritySettings,
} from './security-settings';
import { passwordRuleError } from './password-rule';
import { assertEmailFree, cleanEmail } from '../users/user-email';
import {
  PASSWORD_CHANGE_REQUIRED,
  assertFactoryOpen,
  tempPasswordExpired,
  tempPasswordExpiredError,
} from './session-check';

/** GET /auth/session: what the portal compares its idle timer with (ISO times, server clock). */
export interface PortalSessionState {
  lastActiveAt: string;
  idleMinutes: number;
  serverNow: string;
}

export interface PublicUser {
  id: string;
  name: string;
  role: AppRole;
  phone: string;
  /** Factory-side roles only. */
  factory?: string;
  /**
   * The role's server-stored permission map — the portal's `can()` reads this.
   * Factory-side roles only; estate roles have no portal permissions.
   */
  permissions?: Record<ModuleKey, PermissionLevel>;
  /** Estate-side roles only. */
  estate?: string;
  /** Portal: a temporary password is in use — every route but /auth/me and change-password is refused. */
  mustChangePassword?: boolean;
  /** Portal: the live idle limit, so the portal can warn 2 minutes before it signs out. */
  idleMinutes?: number;
  /** GET /auth/me, factory-side roles only (Profile): the login's contact email, or null. */
  email?: string | null;
  /** GET /auth/me, factory-side roles only (Profile): the HR record's NIC, or null. */
  nic?: string | null;
}

/** POST /auth/change-password (portal): every field is checked on the server. */
export interface PortalPasswordChange {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}

export const PASSWORDS_DONT_MATCH = "The two new passwords don't match.";
export const CURRENT_PASSWORD_WRONG = 'The current password is incorrect.';
export const SAME_PASSWORD =
  'Choose a new password different from the current one.';

export interface LoginResult {
  accessToken: string;
  user: PublicUser;
  /** Portal: true while a temporary password is in use — the portal sends the user to change it. */
  mustChangePassword?: boolean;
}

/** 5 wrong passwords in a row lock the login for 15 minutes (Users-Roles-Addendum §7). */
export const LOCKOUT_THRESHOLD = 5;
export const LOCKOUT_MINUTES = 15;

/**
 * The one answer for an unknown phone AND a wrong password, on every sign-in (portal, mobile,
 * agent), so the response never tells whether a number has an account. Messages given only after
 * a correct password (suspended, no profile, wrong app) are unchanged; so is the lockout.
 */
export const SIGN_IN_FAILED = 'Incorrect phone number or password.';

/** The one answer when a phone or NIC is already registered (POST /auth/mobile/register). */
export const REGISTER_FAILED =
  "We couldn't complete registration. If you already have an account, sign in or contact the factory.";

/**
 * Compared against when the phone has no account, so an unknown number costs the same bcrypt work
 * as a wrong password (cost 10, like every stored hash) and answers in the same time.
 */
const DUMMY_HASH = bcrypt.hashSync(`no-account-${Math.random()}`, 10);
const PLATFORM_DUMMY_HASH = bcrypt.hashSync(
  `no-platform-account-${Math.random()}`,
  12,
);
const SUPER_ADMIN_BCRYPT_COST = 12;

export interface PlatformPublicUser {
  id: string;
  name: string;
  email: string;
  role: 'SUPER_ADMIN';
  mustChangePassword: boolean;
}

export interface PlatformLoginResult {
  accessToken: string;
  user: PlatformPublicUser;
  mustChangePassword: boolean;
}

export function lockedMinutesLeft(
  user: Pick<User, 'locked_until'>,
  now: Date,
): number {
  if (!user.locked_until) return 0;
  const ms = new Date(user.locked_until).getTime() - now.getTime();
  return ms > 0 ? Math.ceil(ms / 60_000) : 0;
}

export interface AgentLoginResult {
  accessToken: string;
  agent: { id: number; name: string; phone: string; role: string };
  /** true while the one-time temporary password is still in use — the app must force a change */
  mustChangePassword: boolean;
}

export interface AgentSessionResult {
  agent: { id: number; name: string; phone: string; role: string };
  mustChangePassword: boolean;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    @InjectRepository(RolePermissionEntity)
    private readonly permissionRepo: Repository<RolePermissionEntity>,
    private readonly agentDirectory: AgentDirectoryService,
    @Optional() private readonly audit?: AuditService,
    @Optional() private readonly sessions?: PortalSessionService,
    @Optional() private readonly security?: SecuritySettingsService,
  ) {}

  private async securitySettings(): Promise<SecuritySettings> {
    return (await this.security?.get()) ?? DEFAULT_SECURITY_SETTINGS;
  }

  /**
   * Refuses an expired temporary password at sign-in — only once the password itself was right,
   * so the answer never tells a stranger anything. Audited, like the platform-admin refusal.
   */
  private async refuseExpiredTempPassword(
    user: User,
    now: Date = new Date(),
  ): Promise<void> {
    if (!tempPasswordExpired(user, now)) return;
    await this.audit?.record(SYSTEM_ACTOR, {
      action: 'Sign-in refused: temporary password expired',
      module: 'Administration',
      record: `USR-${String(user.id).padStart(4, '0')} ${user.name ?? ''}`
        .trim()
        .slice(0, 120),
      recordHref: '/admin/users',
      details: `Temporary password expired at ${new Date(
        user.temp_password_expires_at as Date,
      ).toISOString()}; a new one is needed`,
    });
    throw tempPasswordExpiredError();
  }

  /**
   * Lockout gate shared by portal, mobile and agent sign-in: a locked login is refused even with
   * the right password; a wrong password counts towards the lock; a right one resets the count.
   */
  private async verifyPassword(
    user: User,
    password: string,
    now: Date = new Date(),
    /** what a wrong password answers: sign-in's neutral message, or Profile's own */
    wrongMessage: string = SIGN_IN_FAILED,
  ): Promise<void> {
    const left = lockedMinutesLeft(user, now);
    if (left > 0) {
      throw new UnauthorizedException(
        `Too many wrong passwords. Try again in ${left} minute${left === 1 ? '' : 's'}.`,
      );
    }
    if (!(await bcrypt.compare(password, user.password_hash))) {
      const failures = (user.failed_login_count ?? 0) + 1;
      if (failures >= LOCKOUT_THRESHOLD) {
        const until = new Date(now.getTime() + LOCKOUT_MINUTES * 60_000);
        await this.usersService.setLoginFailures(user.id, 0, until);
        await this.audit?.record(SYSTEM_ACTOR, {
          action: 'Locked user after failed sign-ins',
          module: 'Administration',
          record: `USR-${String(user.id).padStart(4, '0')} ${user.name ?? ''}`
            .trim()
            .slice(0, 120),
          recordHref: '/admin/users',
          details: `${LOCKOUT_THRESHOLD} wrong passwords in a row; locked for ${LOCKOUT_MINUTES} minutes`,
          after: { lockedUntil: until.toISOString() },
        });
        throw new UnauthorizedException(
          `Too many wrong passwords. Try again in ${LOCKOUT_MINUTES} minutes.`,
        );
      }
      await this.usersService.setLoginFailures(user.id, failures, null);
      throw new UnauthorizedException(wrongMessage);
    }
    if ((user.failed_login_count ?? 0) > 0 || user.locked_until) {
      await this.usersService.setLoginFailures(user.id, 0, null);
    }
  }

  async login(phone: string, password: string): Promise<LoginResult> {
    const user = await this.usersService.findByPhone(phone);

    if (!user) {
      // the same bcrypt work and the same answer as a wrong password
      await bcrypt.compare(password, DUMMY_HASH);
      throw new UnauthorizedException(SIGN_IN_FAILED);
    }

    return this.loginWithUser(user, password);
  }

  async platformLogin(
    email: string,
    password: string,
  ): Promise<PlatformLoginResult> {
    const user = await this.usersService.findSuperAdminByEmail(email);
    if (!user) {
      await bcrypt.compare(password, PLATFORM_DUMMY_HASH);
      throw new UnauthorizedException(SIGN_IN_FAILED);
    }

    await this.verifyPassword(user, password);
    if (user.status !== 'ACTIVE') {
      throw new UnauthorizedException(SIGN_IN_FAILED);
    }

    await this.usersService.markLogin(user.id);
    const payload: PlatformJwtPayload = {
      sub: String(user.id),
      role: 'SUPER_ADMIN',
      tv: user.token_version ?? 0,
    };
    const publicUser = this.platformPublicUser(user);
    return {
      accessToken: this.jwtService.sign(payload),
      user: publicUser,
      mustChangePassword: user.must_change_password,
    };
  }

  async platformMe(userId: number): Promise<PlatformPublicUser> {
    const user = await this.usersService.findById(userId);
    if (!user || user.role !== 'SUPER_ADMIN' || user.status !== 'ACTIVE') {
      throw new UnauthorizedException(
        'This platform account is no longer available.',
      );
    }
    return this.platformPublicUser(user);
  }

  async changePlatformPassword(
    userId: number,
    currentPassword: string | undefined,
    newPassword: string,
  ): Promise<PlatformLoginResult> {
    const user = await this.usersService.findById(userId);
    if (!user || user.role !== 'SUPER_ADMIN' || user.status !== 'ACTIVE') {
      throw new UnauthorizedException(
        'This platform account is no longer available.',
      );
    }
    if (
      !currentPassword ||
      !(await bcrypt.compare(currentPassword, user.password_hash))
    ) {
      throw new UnauthorizedException('The current password is incorrect.');
    }
    if (currentPassword === newPassword) {
      throw new ConflictException(
        'Choose a new password different from the current one.',
      );
    }
    if (Buffer.byteLength(newPassword, 'utf8') > 72) {
      throw new BadRequestException(
        'The new password must be at most 72 UTF-8 bytes.',
      );
    }

    const tokenVersion = await this.usersService.setPassword(
      userId,
      await bcrypt.hash(newPassword, SUPER_ADMIN_BCRYPT_COST),
      { bumpTokenVersion: true },
    );
    const updatedUser = {
      ...user,
      must_change_password: false,
      token_version: tokenVersion,
    };
    const payload: PlatformJwtPayload = {
      sub: String(userId),
      role: 'SUPER_ADMIN',
      tv: tokenVersion,
    };
    return {
      accessToken: this.jwtService.sign(payload),
      user: this.platformPublicUser(updatedUser),
      mustChangePassword: false,
    };
  }

  private platformPublicUser(user: User): PlatformPublicUser {
    return {
      id: String(user.id),
      name: user.name,
      email: user.email ?? '',
      role: 'SUPER_ADMIN',
      mustChangePassword: user.must_change_password,
    };
  }

  /**
   * Unified mobile login for Estate Owners, Estate Managers,
   * and Collection Agents.
   */

  async mobileLogin(
    phone: string,
    password: string,
  ): Promise<LoginResult | AgentLoginResult> {
    const user = await this.usersService.findByPhone(phone);

    if (!user) {
      // the same bcrypt work and the same answer as a wrong password
      await bcrypt.compare(password, DUMMY_HASH);
      throw new UnauthorizedException(SIGN_IN_FAILED);
    }

    // Allow only the three roles supported by the mobile app — told only to someone with the
    // right password, so the answer never reveals which kind of account a number has.
    if (
      user.role !== 'estate_owner' &&
      user.role !== 'estate_manager' &&
      user.role !== 'collection_agent'
    ) {
      await this.verifyPassword(user, password);
      throw new UnauthorizedException(
        'This account does not have a mobile dashboard.',
      );
    }

    if (user.role === 'collection_agent') {
      return this.agentLoginWithUser(user, password);
    }

    return this.loginWithUser(user, password);
  }

  async requireEstateSession(
    token: string | null,
  ): Promise<{ userId: number; role: 'Estate Owner' | 'Estate Manager' }> {
    if (!token) throw new UnauthorizedException();
    const actor = await this.jwtService
      .verifyAsync<JwtPayload>(token)
      .catch(() => {
        throw new UnauthorizedException();
      });
    const userId = Number(actor.sub);
    if (!Number.isSafeInteger(userId) || userId < 1) {
      throw new UnauthorizedException();
    }
    if (actor.role !== 'Estate Owner' && actor.role !== 'Estate Manager') {
      throw new ForbiddenException();
    }
    const user = await this.usersService.findById(userId);
    const expectedRole =
      actor.role === 'Estate Owner' ? 'estate_owner' : 'estate_manager';
    if (user?.role !== expectedRole || user.status !== 'active') {
      throw new ForbiddenException();
    }
    if ((actor.tv ?? 0) !== (user.token_version ?? 0)) {
      throw new UnauthorizedException(
        'Your session has ended; please sign in again.',
      );
    }
    return { userId, role: actor.role };
  }

  async requireEstateOwner(token: string | null): Promise<number> {
    const actor = await this.requireEstateSession(token);
    if (actor.role !== 'Estate Owner') throw new ForbiddenException();
    return actor.userId;
  }

  async registerEstateManager(
    token: string | null,
    dto: RegisterEstateManagerDto,
  ) {
    const ownerId = await this.requireEstateOwner(token);
    if (dto.dateOfBirth > new Date().toISOString().slice(0, 10)) {
      throw new BadRequestException('Date of birth cannot be in the future.');
    }
    const hash = await bcrypt.hash(dto.password, 10);
    return this.usersService.createEstateManager(ownerId, dto, hash);
  }

  async register(
    name: string,
    phone: string,
    nic: string,
    password: string,
  ): Promise<LoginResult> {
    const [existingPhone, existingNic] = await Promise.all([
      this.usersService.findByPhone(phone),
      this.usersService.findByNic(nic),
    ]);
    // one answer for a phone and a NIC already registered, so the form can't be used to find
    // out which numbers have accounts (an open, public endpoint)
    if (existingPhone || existingNic) {
      throw new ConflictException(REGISTER_FAILED);
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const user = await this.usersService.createEstateOwner(
      name,
      phone,
      nic,
      passwordHash,
    );

    const accessToken = await this.jwtService.signAsync({
      sub: String(user.id),
      role: 'Estate Owner',
      tv: user.token_version ?? 0,
    });

    return {
      accessToken,
      user: {
        id: String(user.id),
        name,
        role: 'Estate Owner',
        phone: user.phone,
      },
    };
  }

  /**
   * Direct agent sign-in endpoint for clients that authenticate agents separately.
   * The mobile app uses mobileLogin() to choose the correct session by account role.
   */

  async agentLogin(phone: string, password: string): Promise<AgentLoginResult> {
    const user = await this.usersService.findByPhone(phone);

    if (!user) {
      // the same bcrypt work and the same answer as a wrong password
      await bcrypt.compare(password, DUMMY_HASH);
      throw new UnauthorizedException(SIGN_IN_FAILED);
    }

    return this.agentLoginWithUser(user, password);
  }

  async agentSession(userId: number): Promise<AgentSessionResult> {
    const user = await this.usersService.findById(userId);
    if (!user || user.role !== 'collection_agent') {
      throw new UnauthorizedException(
        'This account is not a collection agent.',
      );
    }
    if (user.status !== 'active') {
      throw new ForbiddenException({
        code: 'AGENT_SESSION_INVALID',
        message: 'This login has been suspended. Contact your factory.',
      });
    }

    const [agent, role] = await Promise.all([
      this.agentDirectory.byUserId(userId),
      this.agentDirectory.roleByUserId(userId),
    ]);
    if (!agent || !role) {
      throw new ForbiddenException({
        code: 'AGENT_SESSION_INVALID',
        message: 'This account is not an active collection agent.',
      });
    }

    return {
      agent: {
        id: agent.agentId,
        name: agent.name,
        phone: user.phone,
        role,
      },
      mustChangePassword: user.must_change_password,
    };
  }

  private async loginWithUser(
    user: User,
    password: string,
  ): Promise<LoginResult> {
    await this.verifyPassword(user, password);

    if (user.status !== 'active') {
      throw new UnauthorizedException(
        user.status === 'suspended'
          ? ESTATE_ACCOUNT_SUSPENDED_MESSAGE
          : 'This account is not active. Contact an administrator.',
      );
    }
    await this.refuseExpiredTempPassword(user);

    await this.usersService.markLogin(user.id);

    switch (user.role) {
      case 'estate_owner': {
        const publicUser = await this.buildEstateOwnerPublicUser(
          user.id,
          user.phone,
          user.role,
        );

        const payload: JwtPayload = {
          sub: String(user.id),
          role: publicUser.role,
          tv: user.token_version ?? 0,
        };

        return {
          accessToken: this.jwtService.sign(payload),
          user: publicUser,
        };
      }

      case 'estate_manager': {
        const publicUser = await this.buildEstateManagerPublicUser(
          user.id,
          user.phone,
          user.role,
        );

        const payload: JwtPayload = {
          sub: String(user.id),
          role: publicUser.role,
          tv: user.token_version ?? 0,
        };

        return {
          accessToken: this.jwtService.sign(payload),
          user: publicUser,
        };
      }

      default: {
        const publicUser = await this.buildPublicUser(
          user.id,
          user.phone,
          user.role,
        );

        // a new portal session (idle timeout, Users-Roles-Addendum §4b); its id rides in the token
        const sid = await this.sessions?.start(user.id);
        const payload: JwtPayload = {
          sub: String(user.id),
          role: publicUser.role,
          tv: user.token_version ?? 0,
          ...(sid ? { sid } : {}),
        };

        return {
          accessToken: this.jwtService.sign(payload),
          user: {
            ...publicUser,
            mustChangePassword: user.must_change_password,
            idleMinutes: (await this.securitySettings()).portalIdleMinutes,
          },
          mustChangePassword: user.must_change_password,
        };
      }
    }
  }

  private async agentLoginWithUser(
    user: User,
    password: string,
  ): Promise<AgentLoginResult> {
    await this.verifyPassword(user, password);

    if (user.status !== 'active') {
      throw new UnauthorizedException(
        COLLECTION_AGENT_ACCOUNT_SUSPENDED_MESSAGE,
      );
    }
    await this.refuseExpiredTempPassword(user);

    const agent =
      user.role === 'collection_agent'
        ? await this.agentDirectory.byUserId(user.id)
        : null;
    const role = agent ? await this.agentDirectory.roleByUserId(user.id) : null;

    if (!agent || !role) {
      throw new UnauthorizedException(
        'This account is not a collection agent.',
      );
    }
    // no token for an agent whose factory is missing or not open (Multi-Factory step 2)
    assertFactoryOpen(
      (await this.usersService.getProfile(user.id))?.factoryRef ?? null,
    );

    await this.usersService.markLogin(user.id);

    return {
      // security.agentSessionDays, sliding; carries the token version (agent-session.ts)
      accessToken: signAgentToken(
        this.jwtService,
        user.id,
        user.token_version ?? 0,
        (await this.securitySettings()).agentSessionDays,
      ),
      agent: {
        id: agent.agentId,
        name: agent.name,
        phone: user.phone,
        role,
      },
      mustChangePassword: user.must_change_password,
    };
  }

  /** First sign-in: swap the one-time temporary password for the agent's own. */
  /**
   * Bumps `token_version`, so every other agent session (another phone, a stolen token) ends on
   * its next request; returns a fresh token for this device, which the app must save.
   */
  async changeAgentPassword(
    userId: number,
    currentPassword: string | undefined,
    newPassword: string,
  ): Promise<{ accessToken: string }> {
    const user = await this.usersService.findById(userId);
    if (!user || user.role !== 'collection_agent') {
      throw new UnauthorizedException(
        'This account is not a collection agent.',
      );
    }
    if (user.must_change_password) {
      if (await bcrypt.compare(newPassword, user.password_hash)) {
        throw new ConflictException(
          'Choose a new password different from the current one.',
        );
      }
    } else {
      if (
        !currentPassword ||
        !(await bcrypt.compare(currentPassword, user.password_hash))
      ) {
        throw new UnauthorizedException('The current password is incorrect.');
      }
      if (currentPassword === newPassword) {
        throw new ConflictException(
          'Choose a new password different from the current one.',
        );
      }
    }
    const tv = await this.usersService.setPassword(
      userId,
      await bcrypt.hash(newPassword, 10),
      { bumpTokenVersion: true },
    );
    return {
      accessToken: signAgentToken(
        this.jwtService,
        userId,
        tv,
        (await this.securitySettings()).agentSessionDays,
      ),
    };
  }

  /** Agent sign-out: ends this login's sessions (the version bump refuses every agent token). */
  async agentLogout(userId: number): Promise<void> {
    await this.usersService.bumpTokenVersion(userId);
  }

  /**
   * Portal password change — also how a temporary password is replaced at first sign-in. Bumps
   * `token_version` (signs out every other session) and returns a fresh token for this one.
   */
  async changePortalPassword(
    userId: number,
    input: PortalPasswordChange,
    /** the session making the change: it carries on; every other one is ended */
    sid?: string,
  ): Promise<LoginResult> {
    const { currentPassword, newPassword, confirmPassword } = input;
    const user = await this.usersService.findById(userId);
    if (!user) throw new UnauthorizedException('Account no longer exists.');
    if (newPassword !== confirmPassword) {
      throw new BadRequestException(PASSWORDS_DONT_MATCH);
    }
    const ruleError = passwordRuleError(newPassword);
    if (ruleError) throw new BadRequestException(ruleError);
    if (currentPassword === newPassword) {
      throw new ConflictException(SAME_PASSWORD);
    }
    // the sign-in lockout gate: wrong current passwords count towards the same 5-in-a-row lock,
    // a locked login is refused with the minutes left, and a right one resets the count. Answered
    // as 400, not 401: the session itself is fine, and the portal signs out on any 401.
    try {
      await this.verifyPassword(
        user,
        currentPassword,
        new Date(),
        CURRENT_PASSWORD_WRONG,
      );
    } catch (err) {
      if (err instanceof UnauthorizedException) {
        throw new BadRequestException(err.message);
      }
      throw err;
    }
    const tv = await this.usersService.setPassword(
      userId,
      await bcrypt.hash(newPassword, 10),
      { bumpTokenVersion: true },
    );
    await this.audit?.record(
      { name: user.name, role: toPortalRole(user.role), sub: user.id },
      {
        action: 'Changed own password',
        module: 'Administration',
        record: `USR-${String(user.id).padStart(4, '0')} ${user.name ?? ''}`
          .trim()
          .slice(0, 120),
        details: user.must_change_password
          ? 'Temporary password replaced at sign-in'
          : 'Password changed; other sessions signed out',
      },
    );
    const publicUser = await this.buildPublicUser(
      user.id,
      user.phone,
      user.role,
    );
    const now = new Date();
    const current = sid ? await this.sessions?.find(sid) : null;
    const keep =
      current && current.userId === user.id && !current.endedAt
        ? current.id
        : await this.sessions?.start(user.id, now);
    await this.sessions?.endAllForUser(user.id, 'password_changed', now, keep);
    const payload: JwtPayload = {
      sub: String(user.id),
      role: publicUser.role,
      tv,
      ...(keep ? { sid: keep } : {}),
    };
    return {
      accessToken: this.jwtService.sign(payload),
      user: {
        ...publicUser,
        mustChangePassword: false,
        idleMinutes: (await this.securitySettings()).portalIdleMinutes,
      },
      mustChangePassword: false,
    };
  }

  /** Portal sign-out: ends this session on the server (the token stops working at once). */
  async portalLogout(sid: string | undefined): Promise<void> {
    if (sid) await this.sessions?.end(sid, 'logout');
  }

  /**
   * The portal's heartbeat, sent only after real user input (and "Stay signed in"). The guard
   * has already refused an idle or ended session, so this can never revive one.
   */
  async portalActivity(
    sid: string | undefined,
  ): Promise<{ ok: true; idleMinutes: number }> {
    if (sid) await this.sessions?.touch(sid);
    return {
      ok: true,
      idleMinutes: (await this.securitySettings()).portalIdleMinutes,
    };
  }

  /**
   * The session as the server sees it (GET /auth/session). The guard has already refused an idle
   * or ended one, so this only reports; it never moves `last_active_at`.
   */
  async portalSession(sid: string | undefined): Promise<PortalSessionState> {
    const now = new Date();
    const [session, settings] = await Promise.all([
      sid ? this.sessions?.find(sid) : null,
      this.securitySettings(),
    ]);
    return {
      lastActiveAt: (session?.lastActiveAt ?? now).toISOString(),
      idleMinutes: settings.portalIdleMinutes,
      serverNow: now.toISOString(),
    };
  }

  async me(userId: number): Promise<PublicUser> {
    const user = await this.usersService.findById(userId);
    if (!user) {
      throw new UnauthorizedException('Account no longer exists.');
    }
    if (user.role === 'estate_owner') {
      return this.buildEstateOwnerPublicUser(user.id, user.phone, user.role);
    } else if (user.role === 'estate_manager') {
      return this.buildEstateManagerPublicUser(user.id, user.phone, user.role);
    }
    const contact = await this.usersService.getStaffContact(user.id);
    return {
      ...(await this.buildPublicUser(user.id, user.phone, user.role)),
      mustChangePassword: user.must_change_password,
      idleMinutes: (await this.securitySettings()).portalIdleMinutes,
      email: contact?.email ?? null,
      nic: contact?.nic ?? null,
    };
  }

  /**
   * PATCH /auth/me (Profile): a factory-side user saves their own contact email; add, change or
   * clear. The user is always the token's subject. Name, phone, NIC, role and factory are an
   * Administrator's to change.
   *
   * Email is not used to sign in or to reset a password today, so changing it doesn't ask for the
   * current password. If email is ever used for sign-in or password reset, this must ask for the
   * current password first (through `verifyPassword`, so wrong tries count towards the lock):
   * otherwise anyone at an unlocked computer could point the account at their own address.
   */
  async updateOwnEmail(
    userId: number,
    rawEmail: string | null | undefined,
  ): Promise<PublicUser> {
    const user = await this.usersService.findById(userId);
    if (!user) throw new UnauthorizedException('Account no longer exists.');
    // GET /auth/me stays open during a temporary password; saving anything does not
    if (user.must_change_password) {
      throw new ForbiddenException({
        statusCode: 403,
        code: PASSWORD_CHANGE_REQUIRED,
        message: 'Change your temporary password to continue.',
      });
    }
    const contact = await this.usersService.getStaffContact(user.id);
    if (!contact) {
      throw new ForbiddenException(
        'Only factory staff can edit their profile here.',
      );
    }
    const email = cleanEmail(rawEmail);
    if (email !== (contact.email ?? null)) {
      await assertEmailFree(
        { find: () => this.usersService.allUsers() },
        email,
        user.id,
      );
      await this.usersService.setOwnEmail(user.id, email);
      await this.audit?.record(
        { name: user.name, role: toPortalRole(user.role), sub: user.id },
        {
          action: 'Updated own email',
          module: 'Administration',
          record: `USR-${String(user.id).padStart(4, '0')} ${user.name ?? ''}`
            .trim()
            .slice(0, 120),
          recordHref: '/admin/users',
          details: email
            ? contact.email
              ? 'Contact email changed on Profile'
              : 'Contact email added on Profile'
            : 'Contact email removed on Profile',
          before: { email: contact.email ?? null },
          after: { email },
        },
      );
    }
    return this.me(user.id);
  }
  private async buildEstateManagerPublicUser(
    id: number,
    phone: string,
    dbRole: DbRole,
  ): Promise<PublicUser> {
    const role = toAppRole(dbRole);
    const profile = await this.usersService.getEstateManagerProfile(id);

    if (!profile) {
      throw new UnauthorizedException(
        'No Estate Owner profile found for this account.',
      );
    }
    return {
      id: String(id),
      name: profile.name,
      role,
      phone,
      estate: profile.estate,
    };
  }
  private async buildEstateOwnerPublicUser(
    id: number,
    phone: string,
    dbRole: DbRole,
  ): Promise<PublicUser> {
    const role = toAppRole(dbRole);
    const profile = await this.usersService.getEstateOwnerProfile(id);

    if (!profile) {
      throw new UnauthorizedException(
        'No Estate Owner profile found for this account.',
      );
    }
    return {
      id: String(id),
      name: profile.name,
      role,
      phone,
      estate: profile.estate,
    };
  }

  private async buildPublicUser(
    id: number,
    phone: string,
    dbRole: DbRole,
  ): Promise<PublicUser> {
    const role = toPortalRole(dbRole);
    const profile = await this.usersService.getProfile(id);
    if (!profile) {
      throw new UnauthorizedException(
        'No employee profile found for this account.',
      );
    }
    // no token for staff whose factory is missing or not open (Multi-Factory step 2)
    assertFactoryOpen(profile.factoryRef ?? null);
    // Server-driven permissions: the role's map from the factory's own
    // `role_permissions` rows (M2) — the portal's only source. Empty if unseeded: the portal
    // then shows "Your permissions couldn't be loaded", never an empty menu.
    const factoryId = profile.factoryRef?.id;
    const permRows =
      factoryId == null
        ? []
        : await this.permissionRepo.find({ where: { factoryId, role } });
    return {
      id: String(id),
      name: profile.name,
      role,
      phone,
      factory: profile.factory,
      permissions: roleMapFromRows(permRows, role),
    };
  }
}
