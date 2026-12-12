import {
  Check,
  Column,
  Entity,
  ForeignKey,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Factory } from '../users/factory.entity';
import { User } from '../users/user.entity';
import type { OwnerPaymentMethod } from './estate-map';
import { EstateEntity } from './estate.entity';
import { RouteEntity } from './route.entity';

export type MembershipStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'left'
  | 'suspended';

/**
 * Multi-Factory-Addendum §4–§5: one estate–factory link (a request, then the factory's decision).
 * Mirrors migration 1794400031000 exactly — TypeORM matches CHECKs, FKs and indexes by name.
 *
 * - at most one pending / approved / suspended row per estate and factory (`uq_membership_live`);
 * - a supplier number is never reused within a factory (`uq_membership_supplier_no`);
 * - the route is a route of the same factory: the FK is on `(route_id, factory_id)`.
 */
@Entity('estate_factory_memberships')
@ForeignKey(() => RouteEntity, ['routeId', 'factoryId'], ['id', 'factoryId'], {
  name: 'estate_factory_memberships_route_fkey',
})
@Check(
  'estate_factory_memberships_status_check',
  `"status" IN ('pending', 'approved', 'rejected', 'left', 'suspended')`,
)
@Check(
  'estate_factory_memberships_payout_check',
  `"payout_method" IS NULL OR "payout_method" IN ('bank', 'cash')`,
)
@Check(
  'estate_factory_memberships_terms_check',
  `"status" NOT IN ('approved', 'suspended') OR ("route_id" IS NOT NULL AND "supplier_no" IS NOT NULL AND "payout_method" IS NOT NULL)`,
)
@Check(
  'estate_factory_memberships_reason_check',
  `"status" <> 'rejected' OR length(btrim(coalesce("decision_reason", ''))) > 0`,
)
@Index('uq_membership_live', ['estateId', 'factoryId'], {
  unique: true,
  where: `"status" IN ('pending', 'approved', 'suspended')`,
})
@Index('uq_membership_supplier_no', ['factoryId', 'supplierNo'], {
  unique: true,
  where: `"supplier_no" IS NOT NULL`,
})
@Index('idx_membership_factory_status', ['factoryId', 'status'])
@Index('idx_membership_estate', ['estateId'])
export class EstateMembershipEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'estate_id', type: 'integer' })
  @ForeignKey(() => EstateEntity, {
    name: 'estate_factory_memberships_estate_id_fkey',
  })
  estateId: number;

  @Column({ name: 'factory_id', type: 'integer' })
  @ForeignKey(() => Factory, {
    name: 'estate_factory_memberships_factory_id_fkey',
  })
  factoryId: number;

  @Column({ type: 'varchar', length: 10 })
  status: MembershipStatus;

  /** Set on approval: a route of this factory. */
  @Column({ name: 'route_id', type: 'integer', nullable: true })
  routeId: number | null;

  /** Set on approval: unique within the factory, never reused. */
  @Column({ name: 'supplier_no', type: 'varchar', length: 20, nullable: true })
  supplierNo: string | null;

  /** Set on approval. */
  @Column({
    name: 'payout_method',
    type: 'varchar',
    length: 10,
    nullable: true,
  })
  payoutMethod: OwnerPaymentMethod | null;

  /** The owner's login; null on links the migration backfilled. */
  @Column({ name: 'requested_by', type: 'integer', nullable: true })
  @ForeignKey(() => User, {
    name: 'estate_factory_memberships_requested_by_fkey',
  })
  requestedBy: number | null;

  @Column({
    name: 'requested_at',
    type: 'timestamptz',
    default: () => 'now()',
  })
  requestedAt: Date;

  @Column({ name: 'decided_by', type: 'integer', nullable: true })
  @ForeignKey(() => User, {
    name: 'estate_factory_memberships_decided_by_fkey',
  })
  decidedBy: number | null;

  @Column({
    name: 'decided_by_name',
    type: 'varchar',
    length: 100,
    nullable: true,
  })
  decidedByName: string | null;

  @Column({ name: 'decided_at', type: 'timestamptz', nullable: true })
  decidedAt: Date | null;

  /** The rejection reason (required to reject). An early re-request's reason goes to the audit log. */
  @Column({ name: 'decision_reason', type: 'text', nullable: true })
  decisionReason: string | null;

  /** After a rejection: the estate may ask this factory again from this moment. */
  @Column({ name: 'reapply_after', type: 'timestamptz', nullable: true })
  reapplyAfter: Date | null;
}
