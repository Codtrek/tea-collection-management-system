import {
  Check,
  Column,
  Entity,
  ForeignKey,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { EstateEntity } from '../estates/estate.entity';
import { EstateManager } from '../users/estate-manager.entity';
import { User } from '../users/user.entity';
import { PluckingCompletionReportEntity } from './plucking-completion-report.entity';
import { PluckingEmployeeEntity } from './plucking-employee.entity';

/**
 * Maps `public.daily_plucking_records`: one weighing of one plucker (#219). A worker may be
 * weighed several times a day. Deleting keeps the row (`deleted_at`) so its history stays whole.
 */
@Entity('daily_plucking_records')
@Check(
  'daily_plucking_records_weight_check',
  `"weight_kg" > 0 AND "weight_kg" <= 200`,
)
@Index('idx_daily_plucking_date', ['date'])
@Index('idx_daily_plucking_employee', ['employeeId'])
@Index('idx_daily_plucking_estate_date', ['estateId', 'date'])
@Index('idx_daily_plucking_report', ['completionReportId'])
export class DailyPluckingRecordEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'employee_id', type: 'integer' })
  @ForeignKey(() => PluckingEmployeeEntity, {
    name: 'daily_plucking_records_employee_id_fkey',
  })
  employeeId: number;

  /** The estate's manager when a manager entered it; empty for an owner's entry. */
  @Column({ name: 'manager_id', type: 'integer', nullable: true })
  @ForeignKey(() => EstateManager, {
    name: 'daily_plucking_records_manager_id_fkey',
  })
  managerId: number | null;

  @Column({ name: 'estate_id', type: 'integer' })
  @ForeignKey(() => EstateEntity, {
    name: 'daily_plucking_records_estate_id_fkey',
  })
  estateId: number;

  /** DATE: a `YYYY-MM-DD` string. */
  @Column({ type: 'date' })
  date: string;

  @Column({ name: 'weight_kg', type: 'numeric', precision: 8, scale: 2 })
  weightKg: string;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @Column({ name: 'recorded_by_user_id', type: 'integer' })
  @ForeignKey(() => User, {
    name: 'daily_plucking_records_recorded_by_fkey',
  })
  recordedByUserId: number;

  @Column({ name: 'recorded_at', type: 'timestamptz', default: () => 'now()' })
  recordedAt: Date;

  @Column({ name: 'updated_at', type: 'timestamptz', nullable: true })
  updatedAt: Date | null;

  @Column({ name: 'deleted_at', type: 'timestamptz', nullable: true })
  deletedAt: Date | null;

  /** The report that holds this day, once one is submitted. */
  @Column({ name: 'completion_report_id', type: 'integer', nullable: true })
  @ForeignKey(() => PluckingCompletionReportEntity, {
    name: 'daily_plucking_records_report_fkey',
    onDelete: 'SET NULL',
  })
  completionReportId: number | null;
}
