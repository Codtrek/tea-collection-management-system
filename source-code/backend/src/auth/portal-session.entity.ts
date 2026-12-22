import {
  Check,
  Column,
  Entity,
  ForeignKey,
  Index,
  PrimaryColumn,
} from 'typeorm';
import { User } from '../users/user.entity';

export type PortalSessionEndReason =
  | 'idle'
  | 'logout'
  | 'password_changed'
  | 'password_reset';

/**
 * One factory-portal sign-in (Users-Roles-Addendum §4b). The portal token carries its id as
 * `sid`. `last_active_at` moves only on sign-in and `POST /auth/activity` (real user input),
 * never on an ordinary request, so background refetches can't keep an unattended session alive.
 * An ended row never comes back.
 */
@Entity('portal_sessions')
@Check(
  'portal_sessions_end_reason_check',
  `"end_reason" IS NULL OR "end_reason" IN ('idle', 'logout', 'password_changed', 'password_reset')`,
)
@Index('idx_portal_sessions_user', ['userId'])
export class PortalSessionEntity {
  /** crypto.randomUUID(), made by the app (no DB default) */
  @PrimaryColumn({ type: 'uuid' })
  id: string;

  @Column({ name: 'user_id', type: 'int' })
  @ForeignKey(() => User, {
    name: 'portal_sessions_user_id_fkey',
    onDelete: 'CASCADE',
  })
  userId: number;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @Column({ name: 'last_active_at', type: 'timestamptz' })
  lastActiveAt: Date;

  @Column({ name: 'ended_at', type: 'timestamptz', nullable: true })
  endedAt: Date | null;

  @Column({ name: 'end_reason', type: 'varchar', length: 20, nullable: true })
  endReason: PortalSessionEndReason | null;
}
