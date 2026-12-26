import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../users/user.entity';
import { AdminAuditService } from './admin-audit.service';
import { ADMIN_ROLES } from './admin-auth.constants';

const DAY_MS = 24 * 60 * 60 * 1000;

function configuredMaxAgeDays(config: ConfigService): number {
  const raw = config.get<string>('ADMIN_PASSWORD_MAX_AGE_DAYS');
  const days = raw === undefined ? 90 : Number(raw);
  if (!Number.isInteger(days) || days < 1) {
    throw new Error('ADMIN_PASSWORD_MAX_AGE_DAYS must be a positive integer.');
  }
  return days;
}

@Injectable()
export class AdminPasswordRotationService {
  private readonly maxAgeDays: number;

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly audit: AdminAuditService,
    config: ConfigService,
  ) {
    this.maxAgeDays = configuredMaxAgeDays(config);
  }

  async run(
    now: Date = new Date(),
  ): Promise<{ expired: number; warned: number }> {
    const expired = await this.expireOverdue(now);
    const warned = await this.recordAdvanceWarnings(now);
    return { expired, warned };
  }

  private async expireOverdue(now: Date): Promise<number> {
    const cutoff = new Date(now.getTime() - this.maxAgeDays * DAY_MS);
    return this.users.manager.transaction(async (manager) => {
      const overdue = await manager
        .createQueryBuilder(User, 'user')
        .setLock('pessimistic_write')
        .where('user.status = :status', { status: 'ACTIVE' })
        .andWhere('user.role IN (:...roles)', { roles: ADMIN_ROLES })
        .andWhere('user.must_change_password = false')
        .andWhere('user.password_changed_at IS NOT NULL')
        .andWhere('user.password_changed_at <= :cutoff', { cutoff })
        .getMany();

      let updatedCount = 0;
      for (const user of overdue) {
        const result = await manager.update(
          User,
          { id: user.id, must_change_password: false },
          {
            must_change_password: true,
            token_version: user.token_version + 1,
          },
        );
        if (result.affected !== 1) continue;

        updatedCount += 1;
        const expiresAt = new Date(
          new Date(user.password_changed_at!).getTime() +
            this.maxAgeDays * DAY_MS,
        );
        await this.audit.log(
          {
            actorUserId: null,
            action: 'PASSWORD_EXPIRED_CRON',
            targetType: 'user',
            targetId: String(user.id),
            metadata: {
              passwordMaxAgeDays: this.maxAgeDays,
              passwordExpiresAt: expiresAt.toISOString(),
            },
          },
          manager,
        );
      }
      return updatedCount;
    });
  }

  private async recordAdvanceWarnings(now: Date): Promise<number> {
    const warningStartDays = this.maxAgeDays - 7;
    if (warningStartDays <= 0) return 0;

    const warningStart = new Date(now.getTime() - warningStartDays * DAY_MS);
    const warningEnd = new Date(
      now.getTime() - (warningStartDays + 1) * DAY_MS,
    );
    return this.users.manager.transaction(async (manager) => {
      const dueForWarning = await manager
        .createQueryBuilder(User, 'user')
        .setLock('pessimistic_write')
        .where('user.status = :status', { status: 'ACTIVE' })
        .andWhere('user.role IN (:...roles)', { roles: ADMIN_ROLES })
        .andWhere('user.must_change_password = false')
        .andWhere('user.password_changed_at > :warningEnd', { warningEnd })
        .andWhere('user.password_changed_at <= :warningStart', {
          warningStart,
        })
        .getMany();

      for (const user of dueForWarning) {
        const expiresAt = new Date(
          new Date(user.password_changed_at!).getTime() +
            this.maxAgeDays * DAY_MS,
        );
        await this.audit.log(
          {
            actorUserId: null,
            action: 'PASSWORD_EXPIRATION_WARNING',
            targetType: 'user',
            targetId: String(user.id),
            metadata: {
              warningWindowDays: 7,
              passwordExpiresAt: expiresAt.toISOString(),
            },
          },
          manager,
        );
      }
      return dueForWarning.length;
    });
  }
}
