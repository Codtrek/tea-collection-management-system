import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  ForeignKey,
  Index,
  PrimaryColumn,
} from 'typeorm';
import { Factory } from '../users/factory.entity';
import { User } from '../users/user.entity';
import { EmployeeEntity } from './employee.entity';
import type { DbAdvanceStatus } from './employee-map';

/**
 * EMP-09/10 — employee-requested advance. `deducted` tracks whether an
 * Approved advance has already been applied to a processed payroll run,
 * kept separate from the approval-workflow `status`.
 */
@Entity('salary_advances')
@Check(
  'salary_advances_status_check',
  `"status" IN ('Pending', 'Approved', 'Rejected')`,
)
@Index('idx_salary_advances_employee', ['employeeId'])
@Check(
  'salary_advances_installment_months_check',
  `((installment_months IS NULL) OR (installment_months >= 1))`,
)
@Index('idx_salary_advances_factory', ['factoryId'])
export class SalaryAdvanceEntity {
  /** Business key, e.g. 'EMP-ADV-0231' — not a generated id. */
  @PrimaryColumn({ type: 'varchar', length: 20 })
  id: string;

  @Column({ name: 'employee_id', type: 'int' })
  @ForeignKey(() => EmployeeEntity, {
    name: 'salary_advances_employee_id_fkey',
  })
  employeeId: number;

  @Column({ name: 'employee_name', type: 'varchar', length: 100 })
  employeeName: string;

  @Column({ type: 'decimal', precision: 12, scale: 2 })
  amount: string;

  @Column({ type: 'text' })
  reason: string;

  @Column({ name: 'date_requested', type: 'date' })
  dateRequested: string;

  @Column({ type: 'varchar', length: 20, default: 'Pending' })
  status: DbAdvanceStatus;

  @Column({ default: false })
  deducted: boolean;

  @Column({ name: 'decided_by', type: 'varchar', length: 100, nullable: true })
  decidedBy: string | null;

  @Column({ name: 'decided_on', type: 'timestamp', nullable: true })
  decidedOn: Date | null;

  /** the reason given with the decision — required to reject (Salary-Advances-Addendum) */
  @Column({ name: 'decision_reason', type: 'text', nullable: true })
  decisionReason: string | null;

  /** the payroll month whose row deducts it — reserved at Generate so it's counted once */
  @Column({
    name: 'payroll_period',
    type: 'varchar',
    nullable: true,
    length: 30,
  })
  payrollPeriod: string | null;

  /** the payroll month it was recovered in — stamped at Process */
  @Column({
    name: 'recovered_period',
    type: 'varchar',
    nullable: true,
    length: 30,
  })
  recoveredPeriod: string | null;

  /** the repayment plan (Salary-Advances-Addendum §10) — one deduction = amount × 1 */
  @Column({
    name: 'installment_amount',
    type: 'decimal',
    precision: 12,
    scale: 2,
    nullable: true,
  })
  installmentAmount: string | null;

  @Column({ name: 'installment_months', type: 'int', nullable: true })
  installmentMonths: number | null;

  /** the first payroll month that deducts it ('December 2026') */
  @Column({ name: 'start_period', type: 'varchar', nullable: true, length: 30 })
  startPeriod: string | null;

  /** who requested it — never the person who approves it */
  @Column({ name: 'requested_by_user_id', type: 'int', nullable: true })
  @ForeignKey(() => User, { name: 'salary_advances_requested_by_user_id_fkey' })
  requestedByUserId: number | null;

  @Column({
    name: 'requested_by_name',
    type: 'varchar',
    nullable: true,
    length: 100,
  })
  requestedByName: string | null;

  /** required when the approver changed the requested plan */
  @Column({ name: 'plan_change_note', type: 'text', nullable: true })
  planChangeNote: string | null;

  /** Nullable in the DB, but always filled by its `DEFAULT now()`. */
  @CreateDateColumn({ name: 'created_at', nullable: true })
  createdAt: Date;

  /** The factory this row belongs to, set when it is created (`common/factory-stamp.subscriber.ts`). */
  @Column({ name: 'factory_id', type: 'int', nullable: true })
  @ForeignKey(() => Factory, {
    name: 'salary_advances_factory_id_fkey',
    onDelete: 'RESTRICT',
  })
  factoryId?: number | null;
}
