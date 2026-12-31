import { Check, Column, Entity, ForeignKey, PrimaryColumn } from 'typeorm';
import { Factory } from '../users/factory.entity';

/**
 * ADM-02 — one row per (role, module) cell of a factory's permission matrix. Filled from
 * DEFAULT_PERMISSIONS (`auth/default-permissions.ts`, the one default list); the only source of
 * `useAuth().can()` in the portal.
 */
@Entity('role_permissions')
@Check(
  'role_permissions_level_check',
  `"level" IN ('none', 'view', 'edit', 'approve')`,
)
@Check(
  'role_permissions_role_check',
  `"role" IN ('Administrator', 'Officer', 'Manager', 'ReceivingOfficer')`,
)
export class RolePermissionEntity {
  @PrimaryColumn({ type: 'varchar', length: 20 })
  role: string;

  @PrimaryColumn({ type: 'varchar', length: 30 })
  module: string;

  @Column({ type: 'varchar', length: 10 })
  level: string;

  /** The factory whose matrix this cell is (M2). Each factory sets its own. */
  @PrimaryColumn({ name: 'factory_id', type: 'int' })
  @ForeignKey(() => Factory, {
    name: 'role_permissions_factory_id_fkey',
    onDelete: 'RESTRICT',
  })
  factoryId: number;
}
