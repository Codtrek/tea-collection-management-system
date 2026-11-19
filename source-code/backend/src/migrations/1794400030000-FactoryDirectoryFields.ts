import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Multi-Factory-Addendum §5, step 2: what the factory directory and the platform script need on a
 * factory row. "Area" is the existing `factories.location`.
 *
 * - `status`: an inactive factory's staff and agents can't sign in, and it isn't listed.
 * - `accepting_new_suppliers`: the factory's "Accepting new suppliers" switch.
 *
 * Existing factories stay as they work today: active and taking new estates. With exactly one
 * factory, its contact details come from the Factory Setup profile (that profile is still global).
 * Idempotent: a re-run changes nothing.
 */
export class FactoryDirectoryFields1794400030000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    const firstRun = !(await queryRunner.hasColumn(
      'factories',
      'accepting_new_suppliers',
    ));
    await queryRunner.query(`
ALTER TABLE factories ADD COLUMN IF NOT EXISTS status VARCHAR(10) NOT NULL DEFAULT 'active';
ALTER TABLE factories ADD COLUMN IF NOT EXISTS contact_phone VARCHAR(15);
ALTER TABLE factories ADD COLUMN IF NOT EXISTS contact_email VARCHAR(120);
ALTER TABLE factories ADD COLUMN IF NOT EXISTS accepting_new_suppliers BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE factories DROP CONSTRAINT IF EXISTS factories_status_check;
ALTER TABLE factories ADD CONSTRAINT factories_status_check CHECK (status IN ('active', 'inactive'));
`);
    // Today every factory takes new estates: keep it that way (first run only, so a factory that
    // later switches it off isn't switched back on by a re-run).
    if (firstRun) {
      await queryRunner.query(
        'UPDATE factories SET accepting_new_suppliers = true',
      );
    }
    await queryRunner.query(`
UPDATE factories f
   SET contact_phone = NULLIF(LEFT(BTRIM(s.value->>'contact'), 15), ''),
       contact_email = NULLIF(LEFT(BTRIM(s.value->>'email'), 120), '')
  FROM system_settings s
 WHERE s.key = 'factoryProfile'
   AND f.contact_phone IS NULL AND f.contact_email IS NULL
   AND (SELECT count(*) FROM factories) = 1;
`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
ALTER TABLE factories DROP CONSTRAINT IF EXISTS factories_status_check;
ALTER TABLE factories DROP COLUMN IF EXISTS accepting_new_suppliers;
ALTER TABLE factories DROP COLUMN IF EXISTS contact_email;
ALTER TABLE factories DROP COLUMN IF EXISTS contact_phone;
ALTER TABLE factories DROP COLUMN IF EXISTS status;
`);
  }
}
