import type { MigrationInterface, QueryRunner } from 'typeorm';

export class UploadedMedia1794400041000 implements MigrationInterface {
  name = 'UploadedMedia1794400041000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "uploaded_media" (
        "id" SERIAL PRIMARY KEY,
        "sha256" varchar(64) NOT NULL,
        "public_id" varchar(255) NOT NULL,
        "url" text NOT NULL,
        "mime_type" varchar(100) NOT NULL,
        "uploaded_by_user_id" integer NULL,
        "uploaded_by_role" varchar(64) NOT NULL,
        "captured_at" timestamptz NULL,
        "latitude" double precision NULL,
        "longitude" double precision NULL,
        "created_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "IDX_uploaded_media_sha256"
      ON "uploaded_media" ("sha256")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_uploaded_media_sha256"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "uploaded_media"`);
  }
}
