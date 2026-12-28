import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  ForeignKey,
  Index,
  PrimaryColumn,
  Unique,
} from 'typeorm';
import { Factory } from '../users/factory.entity';
import { EmployeeEntity } from './employee.entity';
import type { DbPayrollStatus, EmployeePaymentMethod } from './employee-map';

/**
 * EMP-11..13 — one row per employee per period. `dayHours`..`nightOtRate`
 * are snapshots captured at `generatePayroll` time (attendance aggregate ×
 * the employee's rates *then*), so a later rate change never retroactively
 * alters a past run — same principle as effective-dated grade rates. NO
 * per-transaction bank charge is deducted (same resolved rule as Estates
 * settlements — see Claude.md's Payment calculation section).
 */
@Entity('payroll_runs')
@Check('payroll_runs_status_check', `"status" IN ('Pending', 'Processed')`)
@Check(
  'payroll_runs_payout_method_check',
  `((payout_method)::text = ANY ((ARRAY['bank'::character varying, 'cash'::character varying])::text[]))`,
)
@Unique('payroll_runs_employee_id_period_key', ['employeeId', 'period'])
@Index('idx_payroll_runs_employee', ['employeeId'])
@Index('idx_payroll_runs_status', ['status'])
@Index('idx_payroll_runs_factory', ['factoryId'])
export class PayrollRunEntity {
  /** Business key, e.g. 'PR-0001' — not a generated id. */
  @PrimaryColumn({ type: 'varchar', length: 20 })
  id: string;

  @Column({ name: 'employee_id', type: 'int' })
  @ForeignKey(() => EmployeeEntity, { name: 'payroll_runs_employee_id_fkey' })
  employeeId: number;

  @Column({ name: 'employee_name', type: 'varchar', length: 100 })
  employeeName: string;

  @Column({ type: 'varchar', length: 20 })
  period: string;

  @Column({
    name: 'day_hours',
    type: 'decimal',
    precision: 6,
    scale: 2,
    default: 0,
  })
  dayHours: string;

  @Column({
    name: 'day_ot_hours',
    type: 'decimal',
    precision: 6,
    scale: 2,
    default: 0,
  })
  dayOtHours: string;

  @Column({
    name: 'night_hours',
    type: 'decimal',
    precision: 6,
    scale: 2,
    default: 0,
  })
  nightHours: string;

  @Column({
    name: 'night_ot_hours',
    type: 'decimal',
    precision: 6,
    scale: 2,
    default: 0,
  })
  nightOtHours: string;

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

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  gross: string;

  @Column({
    name: 'deductions_advances',
    type: 'decimal',
    precision: 12,
    scale: 2,
    default: 0,
  })
  deductionsAdvances: string;

  @Column({
    name: 'deductions_other',
    type: 'decimal',
    precision: 12,
    scale: 2,
    default: 0,
  })
  deductionsOther: string;

  @Column({ type: 'varchar', length: 20, default: 'Pending' })
  status: DbPayrollStatus;

  @Column({ name: 'missing_bank', default: false })
  missingBank: boolean;

  @Column({
    name: 'processed_by',
    type: 'varchar',
    length: 100,
    nullable: true,
  })
  processedBy: string | null;

  @Column({ name: 'processed_on', type: 'timestamp', nullable: true })
  processedOn: Date | null;

  /**
   * How it was going to be paid when it was processed (Bank-File-Addendum). Changing how the
   * employee is paid never changes it. Empty while Pending, and on rows processed before this was
   * recorded: those stay empty, because nobody can know.
   */
  @Column({ name: 'payout_method', type: 'varchar', length: 4, nullable: true })
  payoutMethod: EmployeePaymentMethod | null;

  /** left out of a run (bank-paid, no bank details) with the officer's required reason */
  @Column({ name: 'excluded_reason', type: 'text', nullable: true })
  excludedReason: string | null;

  @Column({ name: 'excluded_by', type: 'varchar', nullable: true, length: 100 })
  excludedBy: string | null;

  @Column({ name: 'excluded_on', type: 'timestamp', nullable: true })
  excludedOn: Date | null;

  /** the leaving month's payroll — the whole advance balance is due (up to the cap) */
  @Column({ name: 'is_final', default: false })
  isFinal: boolean;

  /** Nullable in the DB, but always filled by its `DEFAULT now()`. */
  @CreateDateColumn({ name: 'created_at', nullable: true })
  createdAt: Date;

  /** The factory this row belongs to, set when it is created (`common/factory-stamp.subscriber.ts`). */
  @Column({ name: 'factory_id', type: 'int', nullable: true })
  @ForeignKey(() => Factory, {
    name: 'payroll_runs_factory_id_fkey',
    onDelete: 'RESTRICT',
  })
  factoryId?: number | null;
}
