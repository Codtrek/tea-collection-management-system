import { MigrationInterface, QueryRunner } from 'typeorm';

/** Links a collection request to the plucking completion report it was made for (optional). */
export class ReportIdTeaCollectionRequest1798523430422 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE tea_collection_requests
        ADD COLUMN plucking_report_id INTEGER,
        ADD CONSTRAINT fk_collection_requests_plucking_report
          FOREIGN KEY (plucking_report_id)
          REFERENCES plucking_completion_reports(id)
          ON DELETE SET NULL;
    `);
    await queryRunner.query(`
      CREATE INDEX idx_collection_requests_plucking_report
        ON tea_collection_requests (plucking_report_id);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX idx_collection_requests_plucking_report;
    `);
    await queryRunner.query(`
      ALTER TABLE tea_collection_requests
        DROP CONSTRAINT fk_collection_requests_plucking_report,
        DROP COLUMN plucking_report_id;
    `);
  }
}
