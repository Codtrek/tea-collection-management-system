import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Estate-owner registration verification (Users-Roles-Addendum §12, 2026-12-03).
 *
 * - `users.status` gains `pending` (a self-registered estate owner, until an Officer verifies them)
 *   and `rejected` (an Officer turned the registration down; the row is kept for history).
 * - `tea_estate_owners.self_registered` marks owners who signed up in the app (the queue's
 *   history shows only those), and the table records the decision: verified / rejected / released (phone & NIC freed
 *   after an impersonation), with who, when and why.
 * - Backfill: EVERY owner that exists now is marked verified, so no existing owner is locked out.
 *   No `users.status` row changes.
 *
 * Guarded (IF EXISTS / IF NOT EXISTS / WHERE verified_at IS NULL), so re-running is safe.
 */
export class EstateOwnerVerification1794400029000 implements MigrationInterface {
  name = 'EstateOwnerVerification1794400029000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_status_check;
ALTER TABLE users ADD CONSTRAINT users_status_check
    CHECK (status IN ('active', 'suspended', 'pending', 'rejected'));

ALTER TABLE tea_estate_owners ADD COLUMN IF NOT EXISTS self_registered BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE tea_estate_owners ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ;
ALTER TABLE tea_estate_owners ADD COLUMN IF NOT EXISTS verified_by VARCHAR(100);
ALTER TABLE tea_estate_owners ADD COLUMN IF NOT EXISTS rejected_at TIMESTAMPTZ;
ALTER TABLE tea_estate_owners ADD COLUMN IF NOT EXISTS rejected_by VARCHAR(100);
ALTER TABLE tea_estate_owners ADD COLUMN IF NOT EXISTS rejection_reason TEXT;
ALTER TABLE tea_estate_owners ADD COLUMN IF NOT EXISTS released_at TIMESTAMPTZ;
ALTER TABLE tea_estate_owners ADD COLUMN IF NOT EXISTS released_by VARCHAR(100);
ALTER TABLE tea_estate_owners ADD COLUMN IF NOT EXISTS release_reason TEXT;

UPDATE tea_estate_owners
   SET verified_at = NOW(), verified_by = 'Existing owner (verified by migration)'
 WHERE verified_at IS NULL;
`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Nobody gains access by a rollback: pending / rejected logins become suspended, not active.
    await queryRunner.query(`
UPDATE users SET status = 'suspended' WHERE status IN ('pending', 'rejected');
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_status_check;
ALTER TABLE users ADD CONSTRAINT users_status_check CHECK (status IN ('active', 'suspended'));

ALTER TABLE tea_estate_owners DROP COLUMN IF EXISTS release_reason;
ALTER TABLE tea_estate_owners DROP COLUMN IF EXISTS released_by;
ALTER TABLE tea_estate_owners DROP COLUMN IF EXISTS released_at;
ALTER TABLE tea_estate_owners DROP COLUMN IF EXISTS rejection_reason;
ALTER TABLE tea_estate_owners DROP COLUMN IF EXISTS rejected_by;
ALTER TABLE tea_estate_owners DROP COLUMN IF EXISTS rejected_at;
ALTER TABLE tea_estate_owners DROP COLUMN IF EXISTS verified_by;
ALTER TABLE tea_estate_owners DROP COLUMN IF EXISTS verified_at;
ALTER TABLE tea_estate_owners DROP COLUMN IF EXISTS self_registered;
`);
  }
}
