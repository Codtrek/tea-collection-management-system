import {
  Check,
  Column,
  Entity,
  ForeignKey,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { EstateEntity } from '../estates/estate.entity';
import { EstateOwnerEntity } from '../estates/estate-owner.entity';
import { EstateEmployee } from './estate-employee.entity';

/**
 * Maps `public.tea_estate_managers`. The baseline and migrations define its
 * schema; column types, nullability, defaults and constraint names here mirror
 * those database changes.
 *
 * TypeORM matches foreign keys by name and drops any it does not know, so the
 * `foreignKeyConstraintName` values must stay identical to the database's.
 */
@Entity('tea_estate_managers')
@Check('tea_estate_managers_status_check', `"status" IN ('active', 'inactive')`)
export class EstateManager {
  @PrimaryGeneratedColumn()
  id: number;

  /** An employee manages at most one estate: UNIQUE via `tea_estate_managers_employee_id_key`. */
  @Column({ type: 'integer', unique: true })
  employee_id: number;

  @Column({ type: 'integer', nullable: true })
  estate_id: number | null;

  @Column({ type: 'timestamp', nullable: true, default: () => 'now()' })
  assigned_at: Date | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  name: string | null;

  @Column({ type: 'varchar', length: 20, nullable: true })
  nic: string | null;

  @Column({ type: 'text', nullable: true })
  address: string | null;

  @Column({ name: 'contact_number', type: 'varchar', length: 15, nullable: true })
  contact_number: string | null;

  @Column({ name: 'profile_image', type: 'text', nullable: true })
  profile_image: string | null;

  @Column({ name: 'pay_rate', type: 'numeric', precision: 10, scale: 2, nullable: true })
  pay_rate: string | null;

  @Column({ name: 'bank_name', type: 'varchar', length: 100, nullable: true })
  bank_name: string | null;

  @Column({ name: 'bank_branch', type: 'varchar', length: 100, nullable: true })
  bank_branch: string | null;

  @Column({ name: 'owner_id', type: 'integer', nullable: true })
  @ForeignKey(() => EstateOwnerEntity, {
    name: 'tea_estate_managers_owner_id_fkey',
  })
  owner_id: number | null;

  @Column({ type: 'varchar', length: 20, default: 'active' })
  status: 'active' | 'inactive';

  @ManyToOne(() => EstateEmployee)
  @JoinColumn({
    name: 'employee_id',
    foreignKeyConstraintName: 'tea_estate_managers_employee_id_fkey',
  })
  employee: EstateEmployee;

  @ManyToOne(() => EstateEntity)
  @JoinColumn({
    name: 'estate_id',
    foreignKeyConstraintName: 'tea_estate_managers_estate_id_fkey',
  })
  estate: EstateEntity | null;
}
