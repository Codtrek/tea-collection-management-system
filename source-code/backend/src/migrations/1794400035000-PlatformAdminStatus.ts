import type { MigrationInterface, QueryRunner } from 'typeorm';

const USER_STATUSES = ['active', 'suspended', 'ACTIVE', 'SUSPENDED'];

export class PlatformAdminStatus1794400035000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_status_check;
ALTER TABLE users ADD CONSTRAINT users_status_check
    CHECK (status IN (${USER_STATUSES.map((status) => `'${status}'`).join(', ')}));
`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM users WHERE status = 'SUSPENDED') THEN
        RAISE EXCEPTION
            'Cannot revert PlatformAdminStatus while users have status SUSPENDED';
    END IF;
END $$;

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_status_check;
ALTER TABLE users ADD CONSTRAINT users_status_check
    CHECK (status IN ('active', 'suspended', 'ACTIVE'));
`);
  }
}
