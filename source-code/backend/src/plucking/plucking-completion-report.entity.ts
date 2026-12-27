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

export type PluckingReportStatus = 'submitted' | 'returned' | 'reviewed';

/**
 * Maps `public.plucking_completion_reports`: one estate's plucking day, submitted by its manager
 * to the owner (#220). `submitted → reviewed`, or `submitted → returned → submitted` when the
 * owner sends it back with a reason. The total and count are always worked out by the server.
 */
@Entity('plucking_completion_reports')
@Check(
  'plucking_completion_reports_status_check',
  `"status" IN ('submitted', 'returned', 'reviewed')`,
)
@Check(
  'plucking_completion_reports_return_reason_check',
  `"status" <> 'returned' OR "return_reason" IS NOT NULL`,
)
@Index('uq_plucking_reports_estate_day', ['estateId', 'reportDate'], {
  unique: true,
})
export class PluckingCompletionReportEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'manager_id', type: 'integer' })
  @ForeignKey(() => EstateManager, {
    name: 'plucking_completion_reports_manager_id_fkey',
  })
  managerId: number;

  @Column({ name: 'estate_id', type: 'integer' })
  @ForeignKey(() => EstateEntity, {
    name: 'plucking_completion_reports_estate_id_fkey',
  })
  estateId: number;

  /** DATE: a `YYYY-MM-DD` string. */
  @Column({ name: 'report_date', type: 'date' })
  reportDate: string;

  @Column({ name: 'total_weight', type: 'numeric', precision: 10, scale: 2 })
  totalWeight: string;

  @Column({ name: 'record_count', type: 'integer', default: 0 })
  recordCount: number;

  @Column({
    type: 'varchar',
    length: 20,
    nullable: true,
    default: () => "'submitted'",
  })
  status: PluckingReportStatus;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @Column({
    name: 'submitted_at',
    type: 'timestamp',
    nullable: true,
    default: () => 'now()',
  })
  submittedAt: Date | null;

  @Column({ name: 'submitted_by_user_id', type: 'integer', nullable: true })
  @ForeignKey(() => User, {
    name: 'plucking_completion_reports_submitted_by_fkey',
  })
  submittedByUserId: number | null;

  @Column({ name: 'return_reason', type: 'text', nullable: true })
  returnReason: string | null;

  @Column({ name: 'returned_at', type: 'timestamptz', nullable: true })
  returnedAt: Date | null;

  @Column({ name: 'returned_by_user_id', type: 'integer', nullable: true })
  @ForeignKey(() => User, {
    name: 'plucking_completion_reports_returned_by_fkey',
  })
  returnedByUserId: number | null;

  @Column({ name: 'resubmitted_at', type: 'timestamptz', nullable: true })
  resubmittedAt: Date | null;

  @Column({ name: 'reviewed_at', type: 'timestamptz', nullable: true })
  reviewedAt: Date | null;

  @Column({ name: 'reviewed_by_user_id', type: 'integer', nullable: true })
  @ForeignKey(() => User, {
    name: 'plucking_completion_reports_reviewed_by_fkey',
  })
  reviewedByUserId: number | null;
}
