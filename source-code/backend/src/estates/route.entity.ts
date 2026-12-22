import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  ForeignKey,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { Factory } from '../users/factory.entity';
import { User } from '../users/user.entity';

export type RouteStatus = 'active' | 'archived';

/**
 * A factory's collection route (Routes-Addendum). Its estates are the estates whose `route_id`
 * points here, in `route_stop_order`; its days are `route_schedule_weekdays`; who runs it is
 * `route_assignments`. Routes are never deleted, only archived.
 *
 * The only mapping of `public.routes`; it mirrors the migrations exactly, since TypeORM drops any
 * constraint it does not know about.
 */
@Entity('routes')
// the target of the (route_id, factory_id) FKs: a link's / assignment's route is its factory's
@Unique('routes_id_factory_id_key', ['id', 'factoryId'])
@Unique('uq_routes_factory_code', ['factoryId', 'code'])
@Check('routes_status_check', `"status" IN ('active', 'archived')`)
@Check('routes_code_format_check', `"code" ~ '^[A-Z0-9-]{1,20}$'`)
@Check(
  'routes_archived_check',
  `("status" = 'archived') = ("archived_at" IS NOT NULL)`,
)
export class RouteEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'factory_id', type: 'integer' })
  @ForeignKey(() => Factory, { name: 'routes_factory_id_fkey' })
  factoryId: number;

  @Column({ type: 'varchar', length: 100, nullable: true })
  name: string | null;

  /** Short code, unique within the factory: upper-case letters, digits and dashes. */
  @Column({ type: 'varchar', length: 20 })
  code: string;

  /** Free-text area / description. */
  @Column({ type: 'text', nullable: true })
  area: string | null;

  @Column({ type: 'varchar', length: 10, default: 'active' })
  status: RouteStatus;

  @Column({ name: 'created_by_user_id', type: 'integer', nullable: true })
  @ForeignKey(() => User, { name: 'routes_created_by_user_id_fkey' })
  createdByUserId: number | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @Column({ name: 'archived_at', type: 'timestamptz', nullable: true })
  archivedAt: Date | null;
}
