import { MigrationInterface, QueryRunner } from 'typeorm';

export class CancelTeaCollectionRequest1798275436745 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE tea_collection_requests
        ADD COLUMN cancellation_reason TEXT,
        ADD COLUMN cancelled_by_user_id INTEGER,
        ADD CONSTRAINT fk_collection_requests_cancelled_by
          FOREIGN KEY (cancelled_by_user_id)
          REFERENCES users(id)
          ON DELETE SET NULL;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE tea_collection_requests
        DROP CONSTRAINT fk_collection_requests_cancelled_by,
        DROP COLUMN cancelled_by_user_id,
        DROP COLUMN cancellation_reason;
    `);
  }
}
