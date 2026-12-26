import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import type { RegisterEstateManagerDto } from '../auth/dto/register-estate-manager.dto';
import type { PortalFactory } from '../auth/session-check';
import { EstateEmployee } from './estate-employee.entity';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { FactoryEmployee } from './factory-employee.entity';
import { type DbRole, User } from './user.entity';
import { EstateEntity } from '../estates/estate.entity';
import { EstateOwnerEntity } from '../estates/estate-owner.entity';
import { EstateManager } from './estate-manager.entity';
import { EMAIL_TAKEN } from './user-email';

export interface UserProfile {
  name: string;
  factory?: string;
  /** Factory-side logins: `factory_employees.factory_id` and that factory's status. */
  factoryRef?: PortalFactory;
  estate?: string;
}

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
    @InjectRepository(FactoryEmployee)
    private readonly factoryEmployeesRepository: Repository<FactoryEmployee>,
    @InjectRepository(EstateOwnerEntity)
    private readonly estateOwnersRepository: Repository<EstateOwnerEntity>,
    @InjectRepository(EstateEntity)
    private readonly estatesRepository: Repository<EstateEntity>,
    @InjectRepository(EstateManager)
    private readonly estateManagersRepository: Repository<EstateManager>,
  ) {}

  findByPhone(phone: string): Promise<User | null> {
    return this.usersRepository.findOne({ where: { phone } });
  }

  findSuperAdminByEmail(email: string): Promise<User | null> {
    return this.usersRepository
      .createQueryBuilder('user')
      .where('LOWER(user.email) = LOWER(:email)', { email })
      .andWhere('user.role = :role', { role: 'SUPER_ADMIN' })
      .getOne();
  }

  findById(id: number): Promise<User | null> {
    return this.usersRepository.findOne({ where: { id } });
  }

  /**
   * Sets a password and related session state in one update. Returns the resulting token version.
   */
  async setPassword(
    userId: number,
    passwordHash: string,
    opts: {
      bumpTokenVersion?: boolean;
      clearLoginFailures?: boolean;
      requireActive?: boolean;
      allowedRoles?: readonly DbRole[];
    } = {},
  ): Promise<number> {
    const query = this.usersRepository
      .createQueryBuilder()
      .update(User)
      .set({
        password_hash: passwordHash,
        must_change_password: false,
        password_changed_at: new Date(),
        ...(opts.bumpTokenVersion
          ? { token_version: () => '"token_version" + 1' }
          : {}),
        ...(opts.clearLoginFailures
          ? { failed_login_count: 0, locked_until: null }
          : {}),
      })
      .where('id = :userId', { userId });

    if (opts.requireActive) {
      query.andWhere('status = :status', { status: 'active' });
    }
    if (opts.allowedRoles?.length) {
      query.andWhere('role IN (:...allowedRoles)', {
        allowedRoles: [...opts.allowedRoles],
      });
    }

    const result = await query.returning(['token_version']).execute();
    const raw: unknown = result.raw as unknown;
    const first: unknown = Array.isArray(raw)
      ? (raw as unknown[])[0]
      : undefined;
    const tokenVersion =
      first && typeof first === 'object' && 'token_version' in first
        ? first.token_version
        : undefined;
    if (
      !result.affected ||
      (typeof tokenVersion !== 'number' && typeof tokenVersion !== 'string')
    ) {
      throw new NotFoundException('Account is no longer available.');
    }
    return Number(tokenVersion);
  }

  /** Ends every existing session of this user (portal and agent tokens carry the version). */
  async bumpTokenVersion(userId: number): Promise<void> {
    await this.usersRepository.increment({ id: userId }, 'token_version', 1);
  }

  /** Lockout bookkeeping (AuthService.verifyPassword). */
  async setLoginFailures(
    userId: number,
    count: number,
    lockedUntil: Date | null,
  ): Promise<void> {
    await this.usersRepository.update(
      { id: userId },
      { failed_login_count: count, locked_until: lockedUntil },
    );
  }

  /** Stamp a successful login so ADM-02 can show a real "last login". */
  async markLogin(userId: number): Promise<void> {
    await this.usersRepository.update(
      { id: userId },
      { last_login_at: new Date() },
    );
  }

  /**
   * Provisions a login row for a non-portal user registered through the
   * portal (e.g. an estate owner via EST-02). No password is issued through
   * this flow — mobile login/reset is deferred to PLAN.md Phase 3, so a
   * random hash is stored to satisfy the schema in the meantime. Reuses the
   * existing row if this phone is already registered.
   */
  /** `name` fills `users.name` (VARCHAR(32), NOT NULL in the hosted schema). */
  async createUser(phone: string, role: DbRole, name: string): Promise<User> {
    const existing = await this.findByPhone(phone);
    if (existing) return existing;
    const password_hash = await bcrypt.hash(
      randomBytes(24).toString('hex'),
      10,
    );
    const user = this.usersRepository.create({
      phone,
      password_hash,
      role,
      name: name.trim().slice(0, 32),
    });
    return this.usersRepository.save(user);
  }

  findByNic(nic: string): Promise<User | null> {
    return this.usersRepository.findOne({ where: { nic } });
  }

  async createEstateManager(
    ownerUserId: number,
    dto: RegisterEstateManagerDto,
    passwordHash: string,
  ) {
    try {
      return await this.usersRepository.manager.transaction(async (tx) => {
        const owner = await tx.findOneBy(EstateOwnerEntity, {
          userId: ownerUserId,
        });
        const estate =
          owner &&
          (await tx.findOne(EstateEntity, {
            where: { id: dto.estateId, ownerId: owner.id },
            lock: { mode: 'pessimistic_write' },
          }));
        if (!estate) throw new NotFoundException('Estate not found.');
        if (
          estate.managerId != null ||
          (await tx.existsBy(EstateManager, { estate_id: estate.id }))
        ) {
          throw new ConflictException('This estate already has a manager.');
        }
        const name = dto.name.trim();
        const user = await tx.save(User, {
          name,
          phone: dto.phone,
          nic: dto.nic,
          password_hash: passwordHash,
          role: 'estate_manager',
        });
        const employee = await tx.save(EstateEmployee, {
          user_id: user.id,
          estate_id: estate.id,
          name,
          nic: dto.nic,
          date_of_birth: dto.dateOfBirth,
          role: 'manager',
        });
        const manager = await tx.save(EstateManager, {
          employee_id: employee.id,
          estate_id: estate.id,
        });
        await tx.update(EstateEntity, estate.id, { managerId: manager.id });
        return { id: manager.id, name, estateName: estate.name };
      });
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        (error.driverError as { code?: unknown }).code === '23505'
      ) {
        throw new ConflictException(
          'This phone number or NIC is already registered.',
        );
      }
      throw error;
    }
  }

  async createEstateOwner(
    name: string,
    phone: string,
    nic: string,
    password_hash: string,
  ): Promise<User> {
    return this.usersRepository.manager.transaction(async (manager) => {
      const user = manager.create(User, {
        name,
        phone,
        nic,
        password_hash,
        role: 'estate_owner',
      });
      const savedUser = await manager.save(user);

      await manager.save(EstateOwnerEntity, {
        userId: savedUser.id,
        name,
        contact: phone,
        nic,
      });

      return savedUser;
    });
  }
  /** Name + factory affiliation for a factory-side user (Administrator/Officer/Manager). */
  /** The portal user's NIC (null when none is on file) — for the no-self-approval check. */
  async getNic(userId: number): Promise<string | null> {
    const employee = await this.factoryEmployeesRepository.findOne({
      where: { user_id: userId },
    });
    return employee?.nic ?? null;
  }

  /**
   * Profile's contact details for a factory-side user: the login's email and the HR record's NIC.
   * Null when the user has no factory staff record (estate roles, platform admins).
   */
  async getStaffContact(
    userId: number,
  ): Promise<{ email: string | null; nic: string | null } | null> {
    const [user, employee] = await Promise.all([
      this.usersRepository.findOne({ where: { id: userId } }),
      this.factoryEmployeesRepository.findOne({ where: { user_id: userId } }),
    ]);
    if (!user || !employee) return null;
    return { email: user.email ?? null, nic: employee.nic ?? null };
  }

  /**
   * Saves a user's own contact email (Profile). The caller has cleaned it and checked it is free;
   * a race with another save still ends in the same neutral 409 (`users_email_lower_key`).
   */
  async setOwnEmail(userId: number, email: string | null): Promise<void> {
    try {
      await this.usersRepository.update({ id: userId }, { email });
    } catch (err) {
      if (
        err instanceof QueryFailedError &&
        (err.driverError as { code?: string } | undefined)?.code === '23505'
      ) {
        throw new ConflictException(EMAIL_TAKEN);
      }
      throw err;
    }
  }

  /** Every login row, for the email uniqueness check (`assertEmailFree`). */
  allUsers(): Promise<User[]> {
    return this.usersRepository.find();
  }

  async getProfile(userId: number): Promise<UserProfile | null> {
    const employee = await this.factoryEmployeesRepository.findOne({
      where: { user_id: userId },
      relations: { factory: true },
    });
    if (!employee) return null;
    return {
      name: employee.name,
      factory: employee.factory.name,
      factoryRef: { id: employee.factory.id, status: employee.factory.status },
    };
  }

  async getEstateOwnerProfile(userId: number): Promise<UserProfile | null> {
    const estateOwner = await this.estateOwnersRepository.findOne({
      where: { userId },
    });
    if (!estateOwner) return null;
    // a new owner has no estate yet — they add it in the app after signing up, so the profile
    // must not require one (otherwise they could never sign in again)
    const estate = await this.estatesRepository.findOne({
      where: { ownerId: estateOwner.id },
    });
    return { name: estateOwner.name, estate: estate?.name };
  }

  async getPasswordResetNic(
    userId: number,
    role: DbRole,
  ): Promise<string | null> {
    if (role === 'estate_owner') {
      const owner = await this.estateOwnersRepository.findOne({
        where: { userId },
      });
      return owner?.nic ?? null;
    }

    if (role === 'estate_manager') {
      const manager = await this.estateManagersRepository.findOne({
        where: { employee: { user_id: userId } },
        relations: { employee: true },
      });
      return manager?.employee?.nic ?? null;
    }

    return null;
  }

  async getEstateManagerProfile(userId: number): Promise<UserProfile | null> {
    const estateManager = await this.estateManagersRepository
      .createQueryBuilder('estateManager')
      .leftJoinAndSelect('estateManager.employee', 'employee')
      .leftJoinAndSelect('estateManager.estate', 'estate')
      .where('employee.user_id = :userId', { userId })
      .getOne();
    if (!estateManager) return null;
    if (!estateManager.employee) return null;
    return {
      name: estateManager.employee.name,
      estate: estateManager.estate?.name,
    };
  }
}
