import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { PermissionLevel } from '../admin/admin-map';
import { RolePermissionEntity } from '../admin/role-permission.entity';
import { LEVEL_ORDER, levelAtLeast } from '../auth/permissions';

/** Who is asking: a role in one factory. Without a factory nothing is granted. */
export interface PermissionHolder {
  role: string;
  factoryId?: number | null;
}

/**
 * Data-driven gate on the `dispatch` module — reads the same `role_permissions`
 * matrix the portal's `can()` reads (ADM-02), so a factory re-configuring who may
 * mark absence or reassign routes needs no code change. Never hardcode a role here.
 * Each factory has its own matrix (M2): the caller's factory's row is the one read.
 */
@Injectable()
export class DispatchAccessService {
  constructor(
    @InjectRepository(RolePermissionEntity)
    private readonly perms: Repository<RolePermissionEntity>,
  ) {}

  async levelFor(
    who: PermissionHolder,
    module = 'dispatch',
  ): Promise<PermissionLevel> {
    // fail closed: no factory, no grant (never another factory's row)
    if (who.factoryId == null) return 'none';
    const row = await this.perms.findOne({
      where: { factoryId: who.factoryId, role: who.role, module },
    });
    const level = row?.level as PermissionLevel | undefined;
    return level && LEVEL_ORDER.includes(level) ? level : 'none';
  }

  async require(
    who: PermissionHolder,
    needed: Exclude<PermissionLevel, 'none'>,
    what: string,
    module = 'dispatch',
  ): Promise<void> {
    const have = await this.levelFor(who, module);
    if (!levelAtLeast(have, needed)) {
      throw new ForbiddenException(`Your role may not ${what}.`);
    }
  }
}
