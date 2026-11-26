import { MigrationInterface, QueryRunner } from 'typeorm';

export class EstateManager1797687966949 implements MigrationInterface {
  name = 'EstateManager1797687966949';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE tea_estate_managers
        ADD COLUMN name VARCHAR(100),
        ADD COLUMN nic VARCHAR(20),
        ADD COLUMN address TEXT,
        ADD COLUMN contact_number VARCHAR(15),
        ADD COLUMN profile_image TEXT,
        ADD COLUMN pay_rate NUMERIC(10, 2),
        ADD COLUMN bank_name VARCHAR(100),
        ADD COLUMN bank_branch VARCHAR(100),
        ADD COLUMN owner_id INTEGER,
        ADD COLUMN status VARCHAR(20) NOT NULL DEFAULT 'active';

      ALTER TABLE tea_estate_managers
        ADD CONSTRAINT tea_estate_managers_owner_id_fkey
          FOREIGN KEY (owner_id) REFERENCES tea_estate_owners(id),
        ADD CONSTRAINT tea_estate_managers_status_check
          CHECK (status IN ('active', 'inactive'));
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE tea_estate_managers
        DROP CONSTRAINT tea_estate_managers_status_check,
        DROP CONSTRAINT tea_estate_managers_owner_id_fkey,
        DROP COLUMN status,
        DROP COLUMN owner_id,
        DROP COLUMN bank_branch,
        DROP COLUMN bank_name,
        DROP COLUMN pay_rate,
        DROP COLUMN profile_image,
        DROP COLUMN contact_number,
        DROP COLUMN address,
        DROP COLUMN nic,
        DROP COLUMN name;
    `);
  }
}
