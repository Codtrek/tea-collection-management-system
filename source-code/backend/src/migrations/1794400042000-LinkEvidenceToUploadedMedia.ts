import type { MigrationInterface, QueryRunner } from 'typeorm';

export class LinkEvidenceToUploadedMedia1794400042000
  implements MigrationInterface
{
  name = 'LinkEvidenceToUploadedMedia1794400042000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "tea_collection_evidence"
      ADD COLUMN IF NOT EXISTS "uploaded_media_id" integer NULL
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_evidence_uploaded_media"
      ON "tea_collection_evidence" ("uploaded_media_id")
    `);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1
          FROM pg_constraint
          WHERE conname = 'fk_evidence_uploaded_media'
        ) THEN
          ALTER TABLE "tea_collection_evidence"
          ADD CONSTRAINT "fk_evidence_uploaded_media"
          FOREIGN KEY ("uploaded_media_id")
          REFERENCES "uploaded_media" ("id")
          ON DELETE SET NULL;
        END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "tea_collection_evidence"
      DROP CONSTRAINT IF EXISTS "fk_evidence_uploaded_media"
    `);
    await queryRunner.query(`
      DROP INDEX IF EXISTS "idx_evidence_uploaded_media"
    `);
    await queryRunner.query(`
      ALTER TABLE "tea_collection_evidence"
      DROP COLUMN IF EXISTS "uploaded_media_id"
    `);
  }
}
