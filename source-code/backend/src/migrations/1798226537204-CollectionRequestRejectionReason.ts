import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CollectionRequestRejectionReason1798226537204 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
ALTER TABLE tea_collection_request_assignments
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT;
`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
ALTER TABLE tea_collection_request_assignments
  DROP COLUMN IF EXISTS rejection_reason;
`);
  }
}
