import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes, randomInt } from 'node:crypto';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import { EntityManager, Repository } from 'typeorm';
import { User } from '../users/user.entity';
import { AdminAuditService } from './admin-audit.service';
import type { AdminRequestContext } from './admin-auth.service';
import type { AdminPrincipal } from './admin-jwt.strategy';
import type { CreatePlatformAdminDto } from './dto/create-platform-admin.dto';
import type { SetPlatformAdminStatusDto } from './dto/set-platform-admin-status.dto';

const BCRYPT_COST = 12;
const TEMP_PASSWORD_TTL_MS = 24 * 60 * 60 * 1000;
const PLATFORM_ADMIN_FIELDS = [
  'user.id',
  'user.name',
  'user.email',
  'user.phone',
  'user.nic',
  'user.status',
  'user.must_change_password',
  'user.password_changed_at',
  'user.temp_password_expires_at',
  'user.temp_password_requested_at',
  'user.last_login_at',
  'user.created_at',
];

export type PlatformAdminSummary = Pick<
  User,
  | 'id'
  | 'name'
  | 'email'
  | 'phone'
  | 'nic'
  | 'status'
  | 'must_change_password'
  | 'password_changed_at'
  | 'temp_password_expires_at'
  | 'temp_password_requested_at'
  | 'last_login_at'
  | 'created_at'
>;

export interface IssuedPlatformAdmin extends PlatformAdminSummary {
  temporaryPassword: string;
}

function generateTemporaryPassword(): string {
  const lowercase = 'abcdefghijkmnopqrstuvwxyz';
  const uppercase = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const digits = '23456789';
  const symbols = '!@#$%^&*_-+=?';
  const characters = [
    lowercase[randomInt(lowercase.length)],
    uppercase[randomInt(uppercase.length)],
    digits[randomInt(digits.length)],
    symbols[randomInt(symbols.length)],
    ...randomBytes(32).toString('base64url'),
  ];

  for (let index = characters.length - 1; index > 0; index -= 1) {
    const swapIndex = randomInt(index + 1);
    [characters[index], characters[swapIndex]] = [
      characters[swapIndex],
      characters[index],
    ];
  }
  return characters.join('');
}

function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as {
    code?: unknown;
    driverError?: { code?: unknown };
  };
  return candidate.code === '23505' || candidate.driverError?.code === '23505';
}

@Injectable()
export class PlatformAdminsService {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly audit: AdminAuditService,
    private readonly config: ConfigService,
  ) {}

  async list(): Promise<PlatformAdminSummary[]> {
    const users = await this.users
      .createQueryBuilder('user')
      .select(PLATFORM_ADMIN_FIELDS)
      .where('user.role = :role', { role: 'PLATFORM_ADMIN' })
      .orderBy('user.name', 'ASC')
      .addOrderBy('user.id', 'ASC')
      .getMany();
    return users.map((user) => this.summary(user));
  }

  async create(
    dto: CreatePlatformAdminDto,
    actor: AdminPrincipal,
    context: AdminRequestContext,
  ): Promise<IssuedPlatformAdmin> {
    this.assertTemporaryPasswordDeliveryAvailable();
    const name = dto.name.trim();
    const email = dto.email.trim().toLowerCase();
    const phone = dto.phone.trim();
    const nic = dto.nic?.trim() || null;
    if (!name || !email || !phone) {
      throw new BadRequestException('Name, email, and phone are required.');
    }

    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await bcrypt.hash(temporaryPassword, BCRYPT_COST);
    const now = new Date();
    let user: User;

    try {
      user = await this.users.manager.transaction(async (manager) => {
        await this.assertUnique(manager, email, phone, nic);
        const repository = manager.getRepository(User);
        const created = await repository.save(
          repository.create({
            name,
            email,
            phone,
            nic,
            password_hash: passwordHash,
            role: 'PLATFORM_ADMIN',
            status: 'ACTIVE',
            must_change_password: true,
            password_changed_at: null,
            temp_password_expires_at: new Date(
              now.getTime() + TEMP_PASSWORD_TTL_MS,
            ),
            temp_password_requested_at: null,
            token_version: 0,
            failed_login_count: 0,
            locked_until: null,
          }),
        );
        await this.audit.log(
          {
            actorUserId: actor.userId,
            action: 'CREATE_PLATFORM_ADMIN',
            targetType: 'user',
            targetId: String(created.id),
            ...context,
          },
          manager,
        );
        return created;
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(
          'An account with this email or phone number already exists.',
        );
      }
      throw error;
    }

    return { ...this.summary(user), temporaryPassword };
  }

  async resetPassword(
    id: number,
    actor: AdminPrincipal,
    context: AdminRequestContext,
  ): Promise<IssuedPlatformAdmin> {
    this.assertTemporaryPasswordDeliveryAvailable();
    if (id === actor.userId) {
      throw new ForbiddenException('You cannot reset your own password here.');
    }

    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await bcrypt.hash(temporaryPassword, BCRYPT_COST);
    const now = new Date();
    const user = await this.users.manager.transaction(async (manager) => {
      const target = await manager.findOne(User, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      this.assertPlatformAdmin(target);

      const updated = {
        ...target,
        password_hash: passwordHash,
        must_change_password: true,
        temp_password_expires_at: new Date(
          now.getTime() + TEMP_PASSWORD_TTL_MS,
        ),
        temp_password_requested_at: null,
        token_version: target.token_version + 1,
        failed_login_count: 0,
        locked_until: null,
      };
      await manager.update(User, target.id, {
        password_hash: updated.password_hash,
        must_change_password: updated.must_change_password,
        temp_password_expires_at: updated.temp_password_expires_at,
        temp_password_requested_at: updated.temp_password_requested_at,
        token_version: updated.token_version,
        failed_login_count: updated.failed_login_count,
        locked_until: updated.locked_until,
      });
      await this.audit.log(
        {
          actorUserId: actor.userId,
          action: 'RESET_ADMIN_PASSWORD',
          targetType: 'user',
          targetId: String(target.id),
          ...context,
        },
        manager,
      );
      return updated;
    });

    return { ...this.summary(user), temporaryPassword };
  }

  async setStatus(
    id: number,
    dto: SetPlatformAdminStatusDto,
    actor: AdminPrincipal,
    context: AdminRequestContext,
  ): Promise<PlatformAdminSummary> {
    const user = await this.users.manager.transaction(async (manager) => {
      const target = await manager.findOne(User, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      this.assertPlatformAdmin(target);

      if (dto.status === 'SUSPENDED' && target.id === actor.userId) {
        throw new ForbiddenException('You cannot suspend your own account.');
      }
      if (target.status === dto.status) return target;

      const nextTokenVersion =
        target.token_version + (dto.status === 'SUSPENDED' ? 1 : 0);
      await manager.update(User, target.id, {
        status: dto.status,
        token_version: nextTokenVersion,
      });
      await this.audit.log(
        {
          actorUserId: actor.userId,
          action:
            dto.status === 'SUSPENDED'
              ? 'SUSPEND_PLATFORM_ADMIN'
              : 'REACTIVATE_PLATFORM_ADMIN',
          targetType: 'user',
          targetId: String(target.id),
          ...context,
          metadata: { beforeStatus: target.status, afterStatus: dto.status },
        },
        manager,
      );
      return { ...target, status: dto.status, token_version: nextTokenVersion };
    });

    return this.summary(user);
  }

  private assertTemporaryPasswordDeliveryAvailable(): void {
    if (this.config.get<string>('NODE_ENV') === 'production') {
      throw new ServiceUnavailableException(
        'Temporary-password email delivery is not configured.',
      );
    }
  }

  private async assertUnique(
    manager: EntityManager,
    email: string,
    phone: string,
    nic: string | null,
  ): Promise<void> {
    const repository = manager.getRepository(User);
    const emailExists = await repository
      .createQueryBuilder('user')
      .where('LOWER(user.email) = :email', { email })
      .getOne();
    if (emailExists) {
      throw new ConflictException('An account with this email already exists.');
    }
    const phoneExists = await repository.findOne({ where: { phone } });
    if (phoneExists) {
      throw new ConflictException(
        'An account with this phone number already exists.',
      );
    }
    if (nic) {
      const nicExists = await repository.findOne({ where: { nic } });
      if (nicExists) {
        throw new ConflictException(
          'An account with this NIC already exists.',
        );
      }
    }
  }

  private assertPlatformAdmin(user: User | null): asserts user is User {
    if (!user || user.role !== 'PLATFORM_ADMIN') {
      throw new NotFoundException('Platform Admin account not found.');
    }
  }

  private summary(user: User): PlatformAdminSummary {
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      nic: user.nic,
      status: user.status,
      must_change_password: user.must_change_password,
      password_changed_at: user.password_changed_at,
      temp_password_expires_at: user.temp_password_expires_at,
      temp_password_requested_at: user.temp_password_requested_at,
      last_login_at: user.last_login_at,
      created_at: user.created_at,
    };
  }
}
