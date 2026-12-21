import type { MigrationInterface, QueryRunner } from 'typeorm';

const USER_ROLES = [
  'estate_owner',
  'estate_manager',
  'plucking_employee',
  'collection_agent',
  'receiving_officer',
  'factory_admin',
  'factory_officer',
  'factory_manager',
  'SUPER_ADMIN',
];

const USER_STATUSES = ['active', 'suspended', 'ACTIVE'];

export class SuperAdminAuth1794400033000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
    CHECK (role IN (${USER_ROLES.map((role) => `'${role}'`).join(', ')}));

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_status_check;
ALTER TABLE users ADD CONSTRAINT users_status_check
    CHECK (status IN (${USER_STATUSES.map((status) => `'${status}'`).join(', ')}));
`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
    CHECK (role IN (
        'estate_owner', 'estate_manager', 'plucking_employee', 'collection_agent',
        'receiving_officer', 'factory_admin', 'factory_officer', 'factory_manager'
    ));

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_status_check;
ALTER TABLE users ADD CONSTRAINT users_status_check
    CHECK (status IN ('active', 'suspended'));
`);
  }
}
