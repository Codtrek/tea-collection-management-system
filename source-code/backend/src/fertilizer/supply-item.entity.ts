import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  ForeignKey,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Factory } from '../users/factory.entity';

/**
 * #192 — the list of items a factory stocks or gives out: fertilizer and beneficiary items
 * (rice, food…). Each factory has its own list. Batches, prices and requests still carry the
 * item's name as text; a new batch or price must name an active item from this list.
 * Items are never deleted: an inactive one is hidden from new batches and prices only.
 */
@Entity('supply_items')
@Check('supply_items_kind_check', `"kind" IN ('Fertilizer', 'Beneficiary')`)
@Check('supply_items_unit_check', `"unit" IN ('kg', 'bags')`)
// Expression index (factory_id, lower(btrim(name))) — created by migration SupplyItems; TypeORM
// can't model it. One factory can't have two items whose names differ only by case or spaces.
@Index('supply_items_factory_name_key', { synchronize: false })
@Index('idx_supply_items_factory', ['factoryId'])
export class SupplyItemEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'factory_id', type: 'int' })
  @ForeignKey(() => Factory, {
    name: 'supply_items_factory_id_fkey',
    onDelete: 'RESTRICT',
  })
  factoryId: number;

  /** the same length as the `item` columns on batches, prices and requests */
  @Column({ type: 'varchar', length: 100 })
  name: string;

  @Column({ type: 'varchar', length: 12 })
  kind: 'Fertilizer' | 'Beneficiary';

  /** beneficiary items only: Food, Rice or Other (checked in code); null for fertilizer */
  @Column({ type: 'varchar', length: 30, nullable: true })
  category: string | null;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  /** the unit new batches of this item are counted in, as on batches */
  @Column({ type: 'varchar', length: 4, default: 'kg' })
  unit: 'kg' | 'bags';

  @Column({ default: true })
  active: boolean;

  @Column({ name: 'created_by', type: 'varchar', length: 100 })
  createdBy: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
