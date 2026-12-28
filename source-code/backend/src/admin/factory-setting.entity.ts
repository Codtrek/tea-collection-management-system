import { Column, Entity, ForeignKey, PrimaryColumn } from 'typeorm';
import { Factory } from '../users/factory.entity';

/**
 * A factory's own settings (M2, migration `FactorySettings`): one row per factory and key. This is
 * the only place a factory-level setting is read from (`factory-settings.service.ts`). The
 * platform-wide keys (`security`, the password and session rules) stay in `system_settings`.
 */
@Entity('factory_settings')
export class FactorySettingEntity {
  @PrimaryColumn({ name: 'factory_id', type: 'int' })
  @ForeignKey(() => Factory, {
    name: 'factory_settings_factory_id_fkey',
    onDelete: 'RESTRICT',
  })
  factoryId: number;

  @PrimaryColumn({ type: 'varchar', length: 60 })
  key: string;

  @Column({ type: 'jsonb' })
  value: unknown;

  @Column({ name: 'updated_by', type: 'varchar', length: 100, nullable: true })
  updatedBy: string | null;

  @Column({
    name: 'updated_at',
    type: 'timestamp',
    nullable: true,
    default: () => 'now()',
  })
  updatedAt: Date | null;
}
