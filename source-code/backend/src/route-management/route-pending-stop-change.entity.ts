import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  ForeignKey,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { RouteEntity } from '../estates/route.entity';
import { User } from '../users/user.entity';

export type PendingStopChangeStatus = 'pending' | 'applied' | 'cancelled';

/**
 * A stop change that waits for tomorrow (Routes-Addendum): it was made while one of its routes had
 * already collected today. `estate_ids` is that route's full new stop order. One change can touch
 * two routes (a move): their rows share `change_group` and are applied or cancelled together.
 */
@Entity('route_pending_stop_changes')
@Check(
  'route_pending_stop_changes_status_check',
  `"status" IN ('pending', 'applied', 'cancelled')`,
)
@ForeignKey(() => RouteEntity, ['routeId', 'factoryId'], ['id', 'factoryId'], {
  name: 'route_pending_stop_changes_route_fkey',
})
@Index('uq_route_pending_stop_change', ['routeId'], {
  unique: true,
  where: `"status" = 'pending'`,
})
@Index('idx_route_pending_stop_changes_due', ['status', 'effectiveDate'])
export class RoutePendingStopChangeEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'factory_id', type: 'integer' })
  factoryId: number;

  @Column({ name: 'change_group', type: 'uuid' })
  changeGroup: string;

  @Column({ name: 'route_id', type: 'integer' })
  routeId: number;

  /** The route's whole stop list, in order, as it will be once applied. */
  @Column({ name: 'estate_ids', type: 'integer', array: true })
  estateIds: number[];

  /** 'YYYY-MM-DD' (Colombo): applied from the start of this day. */
  @Column({ name: 'effective_date', type: 'date' })
  effectiveDate: string;

  @Column({ type: 'text', nullable: true })
  reason: string | null;

  @Column({ name: 'created_by_user_id', type: 'integer', nullable: true })
  @ForeignKey(() => User, {
    name: 'route_pending_stop_changes_created_by_user_id_fkey',
  })
  createdByUserId: number | null;

  @Column({ name: 'created_by_name', type: 'varchar', length: 100 })
  createdByName: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'varchar', length: 10, default: 'pending' })
  status: PendingStopChangeStatus;

  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true })
  resolvedAt: Date | null;

  @Column({ name: 'cancel_note', type: 'text', nullable: true })
  cancelNote: string | null;
}
