import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  ForeignKey,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { User } from '../users/user.entity';
import { Factory } from '../users/factory.entity';
import type { PortalInboxType } from '../inbox/inbox-types';

export type NotificationType =
  | 'cover_request'
  | 'cover_response'
  | 'missed_checkin'
  | 'route_reassigned'
  | 'exception_request'
  | 'collection_complete'
  | 'delivery_graded'
  | 'grade_correction'
  | 'fertilizer_approval'
  | 'fertilizer_update'
  | 'holiday_declared'
  | 'holiday_request'
  | 'holiday_cancelled'
  | 'membership_decision'
  | PluckingNotificationType
  | PortalInboxType;

/** The estate side of #220: a manager's completion report and the owner's answers. */
export type PluckingNotificationType =
  | 'plucking_report_submitted'
  | 'plucking_report_returned'
  | 'plucking_report_resubmitted'
  | 'plucking_report_reviewed';

/** In-app notification row (the `notifications` table). Dispatch is its first writer. */
/**
 * The DB CHECK allows more types than this module writes (the rest belong to
 * other flows); it is mirrored in full so TypeORM keeps it.
 */
@Entity('notifications')
@Check(
  'notifications_type_check',
  `"type" IN ('delivery_confirmation', 'otp', 'complaint', 'fertilizer_approval', 'payment_update', 'collection_complete', 'no_agents', 'cover_request', 'cover_response', 'missed_checkin', 'route_reassigned', 'exception_request', 'delivery_graded', 'grade_correction', 'fertilizer_update', 'holiday_declared', 'holiday_request', 'holiday_cancelled', 'membership_decision', 'advance_decided', 'advance_reschedule_decided', 'estate_advance_reschedule_decided', 'pay_change_decided', 'holiday_request_decided', 'holiday_changed', 'payroll_processed', 'settlement_processed', 'grade_correction_decided', 'plucking_report_submitted', 'plucking_report_returned', 'plucking_report_resubmitted', 'plucking_report_reviewed', 'bank_file_cancel_requested', 'bank_file_cancel_decided')`,
)
@Index('idx_notifications_is_read', ['isRead'])
@Index('idx_notifications_user', ['userId'])
/** The portal inbox list: one user's rows in their factory, newest first. */
@Index('idx_notifications_inbox', ['userId', 'factoryId', 'createdAt'], {
  where: `"factory_id" IS NOT NULL`,
})
@Index('uq_notifications_dedupe', ['dedupeKey'], {
  unique: true,
  where: `"dedupe_key" IS NOT NULL`,
})
export class NotificationEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'user_id', type: 'int' })
  @ForeignKey(() => User, { name: 'notifications_user_id_fkey' })
  userId: number;

  @Column({ type: 'varchar', length: 50 })
  type: NotificationType;

  @Column({ type: 'varchar', length: 150, nullable: true })
  title: string | null;

  @Column({ type: 'text', nullable: true })
  body: string | null;

  /** Nullable in the DB, but always filled by its default. */
  @Column({ name: 'is_read', nullable: true, default: false })
  isRead: boolean;

  @Column({ name: 'reference_id', type: 'int', nullable: true })
  referenceId: number | null;

  @Column({
    name: 'reference_type',
    type: 'varchar',
    length: 50,
    nullable: true,
  })
  referenceType: string | null;

  /**
   * The portal inbox's rows only: the recipient's factory when it was written. The inbox reads
   * `user_id = me AND factory_id = my factory`. NULL for the agent app's and owner app's rows.
   */
  @Column({ name: 'factory_id', type: 'int', nullable: true })
  @ForeignKey(() => Factory, {
    name: 'notifications_factory_id_fkey',
    onDelete: 'CASCADE',
  })
  factoryId: number | null;

  /** Portal inbox: when the recipient opened it (or marked all read). */
  @Column({ name: 'read_at', type: 'timestamptz', nullable: true })
  readAt: Date | null;

  /**
   * Portal inbox: the id of what it points at, as text (salary advance ids are strings, a
   * payroll run is a month). With `reference_type` the portal turns it into a link.
   */
  @Column({
    name: 'reference_key',
    type: 'varchar',
    length: 50,
    nullable: true,
  })
  referenceKey: string | null;

  /** Optional idempotency key (UNIQUE when set): a retried send can never store a second row. */
  @Column({ name: 'dedupe_key', type: 'varchar', length: 80, nullable: true })
  dedupeKey: string | null;

  /** Nullable in the DB, but always filled by its `DEFAULT now()`. */
  @CreateDateColumn({ name: 'created_at', nullable: true })
  createdAt: Date;
}
