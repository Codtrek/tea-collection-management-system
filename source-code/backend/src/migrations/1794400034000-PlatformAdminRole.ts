import type { MigrationInterface, QueryRunner } from 'typeorm';

export class PlatformAdminRole1794400034000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (
    role IN (
        'estate_owner',
        'estate_manager',
        'plucking_employee',
        'collection_agent',
        'receiving_officer',
        'factory_admin',
        'factory_officer',
        'factory_manager',
        'SUPER_ADMIN',
        'PLATFORM_ADMIN'
    )
);
`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM users WHERE role = 'PLATFORM_ADMIN') THEN
        RAISE EXCEPTION
            'Cannot revert PlatformAdminRole while PLATFORM_ADMIN users exist';
    END IF;
END $$;

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (
    role IN (
        'estate_owner',
        'estate_manager',
        'plucking_employee',
        'collection_agent',
        'receiving_officer',
        'factory_admin',
        'factory_officer',
        'factory_manager',
        'SUPER_ADMIN'
    )
);
`);
  }
}
