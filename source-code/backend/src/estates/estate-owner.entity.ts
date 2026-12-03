import { Column, Entity, ForeignKey, PrimaryGeneratedColumn } from 'typeorm';
import { User } from '../users/user.entity';

/**
 * Extended 2026-07-26 (Estates + Payments slice) to carry the owner-level
 * fields the portal's `EstateOwner` contract needs (nic/contact/email).
 *
 * The only mapping of `public.tea_estate_owners`; types, lengths and
 * constraint names mirror `src/migrations/baseline.sql` exactly.
 */
@Entity('tea_estate_owners')
export class EstateOwnerEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /** One owner profile per user: UNIQUE via `tea_estate_owners_user_id_key`. */
  @Column({ name: 'user_id', type: 'integer', unique: true })
  @ForeignKey(() => User, { name: 'tea_estate_owners_user_id_fkey' })
  userId: number;

  @Column({ type: 'varchar', length: 100 })
  name: string;

  @Column({ type: 'varchar', length: 20, nullable: true })
  nic: string | null;

  @Column({ type: 'varchar', length: 15, nullable: true })
  contact: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  email: string | null;

  /*
    Registration verification (migration 1794400029000). A self-registered owner's login is
    `pending` (users.status) until an Officer verifies or rejects it; "release" frees the phone and
    NIC after an impersonation. Owners created by staff, and every owner that existed at the
    migration, are verified.
  */
  /** Signed up in the mobile app (POST /auth/mobile/register), not registered by staff. */
  @Column({ name: 'self_registered', type: 'boolean', default: false })
  selfRegistered: boolean;

  @Column({ name: 'verified_at', type: 'timestamptz', nullable: true })
  verifiedAt: Date | null;

  @Column({ name: 'verified_by', type: 'varchar', length: 100, nullable: true })
  verifiedBy: string | null;

  @Column({ name: 'rejected_at', type: 'timestamptz', nullable: true })
  rejectedAt: Date | null;

  @Column({ name: 'rejected_by', type: 'varchar', length: 100, nullable: true })
  rejectedBy: string | null;

  @Column({ name: 'rejection_reason', type: 'text', nullable: true })
  rejectionReason: string | null;

  @Column({ name: 'released_at', type: 'timestamptz', nullable: true })
  releasedAt: Date | null;

  @Column({ name: 'released_by', type: 'varchar', length: 100, nullable: true })
  releasedBy: string | null;

  @Column({ name: 'release_reason', type: 'text', nullable: true })
  releaseReason: string | null;
}
