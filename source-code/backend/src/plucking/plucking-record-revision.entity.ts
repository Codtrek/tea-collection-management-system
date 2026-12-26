import {
  Check,
  Column,
  Entity,
  ForeignKey,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { User } from '../users/user.entity';
import { DailyPluckingRecordEntity } from './daily-plucking-record.entity';

export type EstateActorRole = 'owner' | 'manager';

/** Append-only: each create, edit and delete of a plucking record, with who, when and why. */
@Entity('plucking_record_revisions')
@Check(
  'plucking_record_revisions_action_check',
  `"action" IN ('create', 'edit', 'delete')`,
)
@Check(
  'plucking_record_revisions_role_check',
  `"changed_by_role" IN ('owner', 'manager')`,
)
@Index('idx_plucking_revisions_record', ['recordId'])
export class PluckingRecordRevisionEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'record_id', type: 'integer' })
  @ForeignKey(() => DailyPluckingRecordEntity, {
    name: 'plucking_record_revisions_record_fkey',
    onDelete: 'CASCADE',
  })
  recordId: number;

  @Column({ type: 'varchar', length: 10 })
  action: 'create' | 'edit' | 'delete';

  @Column({
    name: 'old_weight_kg',
    type: 'numeric',
    precision: 8,
    scale: 2,
    nullable: true,
  })
  oldWeightKg: string | null;

  @Column({
    name: 'new_weight_kg',
    type: 'numeric',
    precision: 8,
    scale: 2,
    nullable: true,
  })
  newWeightKg: string | null;

  @Column({ type: 'text', nullable: true })
  reason: string | null;

  @Column({ name: 'changed_by_user_id', type: 'integer' })
  @ForeignKey(() => User, { name: 'plucking_record_revisions_user_fkey' })
  changedByUserId: number;

  @Column({ name: 'changed_by_role', type: 'varchar', length: 10 })
  changedByRole: EstateActorRole;

  @Column({ name: 'changed_at', type: 'timestamptz', default: () => 'now()' })
  changedAt: Date;
}
