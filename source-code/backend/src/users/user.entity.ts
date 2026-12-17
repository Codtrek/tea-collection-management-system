import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/** DB-level roles stored on `users.role` (CHECK constraint `users_role_check`). */
export type DbRole =
  | 'estate_owner'
  | 'estate_manager'
  | 'plucking_employee'
  | 'collection_agent'
  | 'receiving_officer'
  | 'factory_admin'
  | 'factory_officer'
  | 'factory_manager'
  | 'SUPER_ADMIN'
  | 'PLATFORM_ADMIN';

/** Account states allowed on `users.status` (CHECK constraint `users_status_check`). */
export type UserStatus = 'active' | 'suspended' | 'ACTIVE' | 'SUSPENDED';

/**
 * Maps `public.users`. The Neon `dev` schema (captured in
 * `src/migrations/baseline.sql`) is the source of truth: column types, lengths,
 * nullability, defaults and constraint names here mirror it exactly.
 *
 * TypeORM matches CHECK constraints by name and drops any it does not know, so
 * the `@Check` names must stay identical to the database's.
 */
@Entity('users')
@Check(
  'users_role_check',
  `"role" IN ('estate_owner', 'estate_manager', 'plucking_employee', 'collection_agent', 'receiving_officer', 'factory_admin', 'factory_officer', 'factory_manager', 'SUPER_ADMIN', 'PLATFORM_ADMIN')`,
)
@Check(
  'users_status_check',
  `"status" IN ('active', 'suspended', 'ACTIVE', 'SUSPENDED')`,
)
// Expression index (lower(email)) — created by migration 1794400026000; TypeORM can't model it.
@Index('users_email_lower_key', { synchronize: false })
export class User {
  @PrimaryGeneratedColumn()
  id: number;

  /** UNIQUE via `users_phone_key`. */
  @Column({ type: 'varchar', length: 15, unique: true })
  phone: string;

  @Column({ type: 'varchar', length: 32 })
  name: string;

  @Column({ type: 'text' })
  password_hash: string;

  /** Timestamp for password-rotation policy. */
  @Column({ name: 'password_changed_at', type: 'timestamptz', nullable: true })
  password_changed_at: Date | null;

  /** Expiration time for a newly generated temporary password. */
  @Column({
    name: 'temp_password_expires_at',
    type: 'timestamptz',
    nullable: true,
  })
  temp_password_expires_at: Date | null;

  /** Timestamp when a platform administrator requested a replacement temporary password. */
  @Column({
    name: 'temp_password_requested_at',
    type: 'timestamptz',
    nullable: true,
  })
  temp_password_requested_at: Date | null;

  @Column({ type: 'varchar', length: 30 })
  role: DbRole;

  /** ADM-02 — a suspended account is rejected at login. */
  @Column({ type: 'varchar', length: 20, default: 'active' })
  status: UserStatus;

  /** A login provisioned by registration starts with a one-time temporary password; mobile blocks until it is changed. */
  @Column({ name: 'must_change_password', type: 'boolean', default: false })
  must_change_password: boolean;

  /** Stamped on each successful login; shown as "last login" in Users & Roles. */
  @Column({ name: 'last_login_at', type: 'timestamp', nullable: true })
  last_login_at: Date | null;

  /** Nullable in the DB, but always filled by its `DEFAULT now()`. */
  @CreateDateColumn({ type: 'timestamp', nullable: true })
  created_at: Date;

  /** Optional (most existing users have none); UNIQUE via `users_nic_unique`. */
  @Column({ type: 'varchar', length: 12, nullable: true, unique: true })
  nic: string | null;

  /** Optional contact email (Users & Roles); unique case-insensitively via `users_email_lower_key`. */
  @Column({ type: 'varchar', length: 120, nullable: true })
  email: string | null;

  /**
   * Bumped on deactivate, role change, password reset or change. The portal JWT carries it as `tv`;
   * a token whose `tv` differs is refused on its next request (immediate revocation).
   */
  @Column({ name: 'token_version', type: 'int', default: 0 })
  token_version: number;

  /** Consecutive wrong passwords; reset on a successful login and when the lock is set. */
  @Column({ name: 'failed_login_count', type: 'int', default: 0 })
  failed_login_count: number;

  /** Login is refused until this moment (5 wrong passwords → 15 minutes). */
  @Column({ name: 'locked_until', type: 'timestamptz', nullable: true })
  locked_until: Date | null;
}
