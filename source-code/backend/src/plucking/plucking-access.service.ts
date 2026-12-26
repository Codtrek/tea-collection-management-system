import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { EstateOwnerEntity } from '../estates/estate-owner.entity';
import { EstateEntity } from '../estates/estate.entity';
import { EstateEmployee } from '../users/estate-employee.entity';
import { EstateManager } from '../users/estate-manager.entity';
import type { EstateActorRole } from './plucking-record-revision.entity';

/** The signed-in estate user (`AuthService.requireEstateSession`). */
export interface EstateActor {
  userId: number;
  role: 'Estate Owner' | 'Estate Manager';
}

/** What the caller may do on one estate. */
export interface EstateAccess {
  estate: EstateEntity;
  userId: number;
  role: EstateActorRole;
  /** `tea_estate_managers.id` when the caller is the estate's manager. */
  managerId: number | null;
}

/**
 * Who may reach an estate's plucking data (#219/#220):
 * - its owner: every estate they own, and only those;
 * - its manager: only the estate they are assigned to now (`tea_estate_managers.estate_id`, and
 *   `estates.manager_id` when set must be the same manager), while their profile is active.
 * Anyone else gets 404, the same as a missing estate. A manager with no estate gets 403.
 */
@Injectable()
export class PluckingAccessService {
  constructor(private readonly db: DataSource) {}

  async forEstate(actor: EstateActor, estateId: number): Promise<EstateAccess> {
    const notFound = () => new NotFoundException('Estate not found.');
    if (actor.role === 'Estate Owner') {
      const owner = await this.db
        .getRepository(EstateOwnerEntity)
        .findOne({ where: { userId: actor.userId } });
      const estate = owner
        ? await this.db
            .getRepository(EstateEntity)
            .findOne({ where: { id: estateId, ownerId: owner.id } })
        : null;
      if (!estate) throw notFound();
      return { estate, userId: actor.userId, role: 'owner', managerId: null };
    }
    const manager = await this.managerOf(actor.userId);
    if (!manager || manager.estate_id === null) {
      throw new ForbiddenException("You aren't assigned to an estate.");
    }
    if (manager.estate_id !== estateId) throw notFound();
    const estate = await this.db
      .getRepository(EstateEntity)
      .findOne({ where: { id: estateId } });
    if (
      !estate ||
      (estate.managerId !== null &&
        estate.managerId !== undefined &&
        estate.managerId !== manager.id)
    ) {
      throw notFound();
    }
    return {
      estate,
      userId: actor.userId,
      role: 'manager',
      managerId: manager.id,
    };
  }

  /** Estates the owner owns (empty for anyone else). */
  async ownedEstateIds(userId: number): Promise<number[]> {
    const owner = await this.db
      .getRepository(EstateOwnerEntity)
      .findOne({ where: { userId } });
    if (!owner) return [];
    const estates = await this.db
      .getRepository(EstateEntity)
      .find({ where: { ownerId: owner.id } });
    return estates.map((e) => e.id);
  }

  /** The caller's current manager row, if their manager profile is active. */
  async managerOf(userId: number): Promise<EstateManager | null> {
    const employee = await this.db.getRepository(EstateEmployee).findOne({
      where: { user_id: userId, role: 'manager', is_active: true },
    });
    if (!employee) return null;
    return this.db
      .getRepository(EstateManager)
      .findOne({ where: { employee_id: employee.id } });
  }

  /** The owner's login for an estate (who gets a submitted report). */
  async ownerUserId(estate: EstateEntity): Promise<number | null> {
    const owner = await this.db
      .getRepository(EstateOwnerEntity)
      .findOne({ where: { id: estate.ownerId } });
    return owner?.userId ?? null;
  }

  /** The login of the manager who submitted a report, if still active (who gets the owner's answer). */
  async managerUserId(managerId: number): Promise<number | null> {
    const manager = await this.db
      .getRepository(EstateManager)
      .findOne({ where: { id: managerId } });
    if (!manager) return null;
    const employee = await this.db.getRepository(EstateEmployee).findOne({
      where: { id: manager.employee_id, is_active: true },
    });
    return employee?.user_id ?? null;
  }

  /** Display names for a set of logins. */
  async names(userIds: number[]): Promise<Map<number, string>> {
    const ids = [...new Set(userIds)];
    if (ids.length === 0) return new Map();
    const rows = await this.db.query<Array<{ id: number; name: string }>>(
      `SELECT u.id, COALESCE(NULLIF(TRIM(o.name), ''), NULLIF(TRIM(e.name), ''), u.name) AS name
         FROM users u
         LEFT JOIN tea_estate_owners o ON o.user_id = u.id
         LEFT JOIN estate_employees e ON e.user_id = u.id
        WHERE u.id = ANY($1)`,
      [ids],
    );
    return new Map(rows.map((r) => [Number(r.id), r.name]));
  }
}
