import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  ForeignKey,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Factory } from '../users/factory.entity';
import type { EmployeePaymentMethod } from './employee-map';
import { User } from '../users/user.entity';
import type { DbEmployeeStatus, DbEmploymentType } from './employee-map';

/**
 * EMP-01..04. Separate from `factory_employees` (the auth/permission subtype
 * table for the 3 factory login roles) — this is the broader HR roster.
 * `userId` stays null for the majority (HR record only, no login). `hasLogin`
 * is a stored flag only in this slice: Employee self-service login is out of
 * scope for the admin portal (see Claude.md), so this module never
 * provisions a `users` row itself, unlike Estates' owner-registration flow.
 */
@Entity('employees')
@Check(
  'employees_employment_type_check',
  `"employment_type" IN ('Permanent', 'Contract', 'Casual')`,
)
@Check(
  'employees_status_check',
  `"status" IN ('Active', 'Suspended', 'Inactive')`,
)
@Check(
  'employees_payment_method_check',
  `((payment_method)::text = ANY ((ARRAY['bank'::character varying, 'cash'::character varying])::text[]))`,
)
@Check(
  'employees_category_check',
  `((category)::text = ANY ((ARRAY['factory'::character varying, 'office'::character varying])::text[]))`,
)
@Index('idx_employees_factory', ['factoryId'])
export class EmployeeEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /** UNIQUE via `employees_user_id_key`. */
  @Column({ name: 'user_id', type: 'int', nullable: true, unique: true })
  @ForeignKey(() => User, { name: 'employees_user_id_fkey' })
  userId: number | null;

  @Column({ type: 'varchar', length: 100 })
  name: string;

  /** UNIQUE via `employees_nic_key`. */
  @Column({ type: 'varchar', length: 20, unique: true })
  nic: string;

  @Column({ type: 'date', nullable: true })
  dob: string | null;

  @Column({ type: 'varchar', length: 20, nullable: true })
  contact: string | null;

  @Column({ type: 'text', nullable: true })
  address: string | null;

  /** Free-text job title (e.g. 'Driver', 'Machine Operator') — not the factory_employees role enum. */
  @Column({ type: 'varchar', length: 50 })
  role: string;

  @Column({ type: 'varchar', length: 50, nullable: true })
  department: string | null;

  @Column({ name: 'hire_date', type: 'date', nullable: true })
  hireDate: string | null;

  @Column({
    name: 'employment_type',
    type: 'varchar',
    length: 20,
    default: 'Permanent',
  })
  employmentType: DbEmploymentType;

  @Column({ type: 'varchar', length: 20, default: 'Active' })
  status: DbEmployeeStatus;

  @Column({ name: 'bank_name', type: 'varchar', length: 100, nullable: true })
  bankName: string | null;

  @Column({ name: 'bank_branch', type: 'varchar', length: 100, nullable: true })
  bankBranch: string | null;

  @Column({ name: 'bank_account', type: 'varchar', length: 50, nullable: true })
  bankAccount: string | null;

  /** how the employee is paid (Payroll filters) — cash-paid employees need no bank details */
  @Column({
    name: 'payment_method',
    type: 'varchar',
    default: 'bank',
    length: 10,
  })
  paymentMethod: EmployeePaymentMethod;

  /** when the employee left — that month's payroll is their final one (Salary-Advances-Addendum §10) */
  @Column({ name: 'deactivated_on', type: 'date', nullable: true })
  deactivatedOn: string | null;

  /** office staff (Shop & Office Act) vs factory workers (Wages Board) — Attendance-Leave-Addendum */
  @Column({ type: 'varchar', default: 'factory', length: 10 })
  category: 'factory' | 'office';

  @Column({
    name: 'day_rate',
    type: 'decimal',
    precision: 8,
    scale: 2,
    default: 0,
  })
  dayRate: string;

  @Column({
    name: 'day_ot_rate',
    type: 'decimal',
    precision: 8,
    scale: 2,
    default: 0,
  })
  dayOtRate: string;

  @Column({
    name: 'night_rate',
    type: 'decimal',
    precision: 8,
    scale: 2,
    default: 0,
  })
  nightRate: string;

  @Column({
    name: 'night_ot_rate',
    type: 'decimal',
    precision: 8,
    scale: 2,
    default: 0,
  })
  nightOtRate: string;

  @Column({ name: 'has_login', default: false })
  hasLogin: boolean;

  @Column({
    name: 'last_updated_by',
    type: 'varchar',
    length: 100,
    nullable: true,
  })
  lastUpdatedBy: string | null;

  @Column({ name: 'last_updated_on', type: 'timestamp', nullable: true })
  lastUpdatedOn: Date | null;

  /** Nullable in the DB, but always filled by its `DEFAULT now()`. */
  @CreateDateColumn({ name: 'created_at', nullable: true })
  createdAt: Date;

  /** The factory this row belongs to, set when it is created (`common/factory-stamp.subscriber.ts`). */
  @Column({ name: 'factory_id', type: 'int', nullable: true })
  @ForeignKey(() => Factory, {
    name: 'employees_factory_id_fkey',
    onDelete: 'RESTRICT',
  })
  factoryId?: number | null;
}
