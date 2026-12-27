import {
  Check,
  Column,
  Entity,
  ForeignKey,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { User } from '../users/user.entity';
import { PluckingCompletionReportEntity } from './plucking-completion-report.entity';

import type { EstateActorRole } from './plucking-record-revision.entity';

/** Append-only: each step of a completion report (submit, return, resubmit, review). */
@Entity('plucking_report_events')
@Check(
  'plucking_report_events_action_check',
  `"action" IN ('submitted', 'returned', 'resubmitted', 'reviewed')`,
)
@Check('plucking_report_events_role_check', `"by_role" IN ('owner', 'manager')`)
@Index('idx_plucking_report_events_report', ['reportId'])
export class PluckingReportEventEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'report_id', type: 'integer' })
  @ForeignKey(() => PluckingCompletionReportEntity, {
    name: 'plucking_report_events_report_fkey',
    onDelete: 'CASCADE',
  })
  reportId: number;

  @Column({ type: 'varchar', length: 12 })
  action: 'submitted' | 'returned' | 'resubmitted' | 'reviewed';

  @Column({ name: 'by_user_id', type: 'integer' })
  @ForeignKey(() => User, { name: 'plucking_report_events_user_fkey' })
  byUserId: number;

  @Column({ name: 'by_role', type: 'varchar', length: 10 })
  byRole: EstateActorRole;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  at: Date;

  @Column({ type: 'text', nullable: true })
  reason: string | null;

  /** The report's total and count at this step. */
  @Column({ name: 'total_weight', type: 'numeric', precision: 10, scale: 2 })
  totalWeight: string;

  @Column({ name: 'record_count', type: 'integer' })
  recordCount: number;
}
