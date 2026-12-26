import { Check, Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** `factories.status`: an inactive factory's staff and agents can't sign in (Multi-Factory-Addendum §6 step 2). */
export type FactoryStatus = 'active' | 'inactive';

/**
 * Maps `public.factories`. The Neon `dev` schema (captured in
 * `src/migrations/baseline.sql`) is the source of truth: column types, lengths
 * and nullability here mirror it exactly. The directory columns come from
 * migration 1794400030000.
 */
@Entity('factories')
@Check('factories_status_check', `"status" IN ('active', 'inactive')`)
export class Factory {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'varchar', length: 100 })
  name: string;

  /** The factory's area, as shown in the factory directory. */
  @Column({ type: 'text', nullable: true })
  location: string | null;

  /** A new factory starts inactive; the platform job switches it on. */
  @Column({ type: 'varchar', length: 10, default: 'inactive' })
  status: FactoryStatus;

  @Column({
    name: 'contact_phone',
    type: 'varchar',
    length: 15,
    nullable: true,
  })
  contactPhone: string | null;

  @Column({
    name: 'contact_email',
    type: 'varchar',
    length: 120,
    nullable: true,
  })
  contactEmail: string | null;

  /** The factory's "Accepting new suppliers" switch: a join request is refused while it is off. */
  @Column({ name: 'accepting_new_suppliers', type: 'boolean', default: false })
  acceptingNewSuppliers: boolean;
}
