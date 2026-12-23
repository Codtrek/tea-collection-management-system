import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  ForeignKey,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { EstateManager } from '../users/estate-manager.entity';
import { EstateOwnerEntity } from './estate-owner.entity';
import type { DbEstateStatus, OwnerPaymentMethod } from './estate-map';
import { RouteEntity } from './route.entity';

/**
 * EST-01..04, EST-09. The route and its stop order are managed on the Routes pages
 * (Routes-Addendum); registration appends the estate to a route of the factory.
 *
 * The only mapping of `public.estates`. The Neon `dev` schema (captured in
 * `src/migrations/baseline.sql`) is the source of truth: types, lengths,
 * defaults and constraint names mirror it exactly, because TypeORM matches
 * CHECKs, FKs and indexes by name and drops any it does not know.
 */
@Entity('estates')
@Check('estates_status_check', `"status" IN ('active', 'inactive')`)
@Index('idx_estates_owner', ['ownerId'])
// Routes-Addendum: an estate on a route has its place in the visiting order; one per place
@Check(
  'estates_route_stop_check',
  `("route_id" IS NULL AND "route_stop_order" IS NULL) OR ("route_id" IS NOT NULL AND "route_stop_order" >= 1)`,
)
@Index('uq_estates_route_stop', ['routeId', 'routeStopOrder'], {
  unique: true,
  where: `"route_id" IS NOT NULL`,
})
@Check(
  'estates_payment_method_check',
  `((payment_method)::text = ANY ((ARRAY['bank'::character varying, 'cash'::character varying])::text[]))`,
)
export class EstateEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'owner_id', type: 'integer' })
  @ForeignKey(() => EstateOwnerEntity, { name: 'estates_owner_id_fkey' })
  ownerId: number;

  @Column({
    name: 'manager_id',
    type: 'integer',
    nullable: true,
  })
  @ForeignKey(() => EstateManager, {
    name: 'estates_manager_id_fkey',
    onDelete: 'SET NULL',
  })
  managerId: number | null;

  @Column({ type: 'varchar', length: 100 })
  name: string;

  @Column({
    name: 'area_acres',
    type: 'numeric',
    precision: 10,
    scale: 2,
    nullable: true,
  })
  areaAcres: string | null;

  @Column({ type: 'text' })
  location: string;

  @Column({ type: 'text', nullable: true })
  address: string | null;

  @Column({ name: 'route_id', type: 'integer', nullable: true })
  @ForeignKey(() => RouteEntity, { name: 'estates_route_id_fkey' })
  routeId: number | null;

  @Column({ name: 'route_name', type: 'varchar', length: 100, nullable: true })
  routeName: string | null;

  /** 1-based place in the route's visiting order; null exactly when there is no route. */
  @Column({ name: 'route_stop_order', type: 'integer', nullable: true })
  routeStopOrder: number | null;

  @Column({ name: 'self_delivery', type: 'boolean', default: false })
  selfDelivery: boolean;

  @Column({ type: 'varchar', length: 20, default: 'active' })
  status: DbEstateStatus;

  @Column({
    name: 'ytd_deliveries_kg',
    type: 'numeric',
    precision: 10,
    scale: 2,
    default: 0,
  })
  ytdDeliveriesKg: string;

  @Column({ name: 'bank_name', type: 'varchar', length: 100, nullable: true })
  bankName: string | null;

  @Column({ name: 'bank_branch', type: 'varchar', length: 100, nullable: true })
  bankBranch: string | null;

  @Column({ name: 'bank_account', type: 'varchar', length: 30, nullable: true })
  bankAccount: string | null;

  /** How the owner is paid (Settlement-Period-View-Addendum). Cash owners need no bank details. */
  @Column({
    name: 'payment_method',
    type: 'varchar',
    default: 'bank',
    length: 10,
  })
  paymentMethod: OwnerPaymentMethod;

  @Column({
    name: 'last_updated_by',
    type: 'varchar',
    length: 100,
    nullable: true,
  })
  lastUpdatedBy: string | null;

  @Column({ name: 'last_updated_on', type: 'timestamp', nullable: true })
  lastUpdatedOn: Date | null;

  /**
   * Added 2026-07-28 (Estate Owner Lifetime History slice) — the tenure
   * anchor for EST-03's "Member since" / EST-10's Tenure Ribbon origin.
   * Distinct from `createdAt` (a row-insert timestamp, always ~seed time for
   * every seeded estate) so backfilled multi-year history is honest.
   *
   * The DB stores this default as `('now'::text)::date`, the equivalent of
   * CURRENT_DATE that TypeORM can match. See the EstatesRegisteredOnDefault migration.
   */
  @Column({
    name: 'registered_on',
    type: 'date',
    default: () => 'CURRENT_DATE',
  })
  registeredOn: string;

  /** Agent Dispatch map pin — nullable; estates without coordinates are skipped on the map. */
  @Column({ type: 'numeric', precision: 9, scale: 6, nullable: true })
  lat: string | null;

  @Column({ type: 'numeric', precision: 9, scale: 6, nullable: true })
  lng: string | null;

  /** Nullable in the DB, but always filled by its `DEFAULT now()`. */
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', nullable: true })
  createdAt: Date;
}
