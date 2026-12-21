import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AdminPasswordHistory1794400036000
  implements MigrationInterface
{
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
CREATE TABLE admin_password_history (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL
        CONSTRAINT admin_password_history_user_id_fkey
        REFERENCES users(id) ON DELETE CASCADE,
    password_hash VARCHAR(255) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_admin_password_history_user_created
    ON admin_password_history (user_id, created_at DESC);
`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
DROP TABLE IF EXISTS admin_password_history;
`);
  }
}
