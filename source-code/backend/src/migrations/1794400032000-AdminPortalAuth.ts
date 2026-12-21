import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AdminPortalAuth1794400032000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS temp_password_expires_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS temp_password_requested_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS admin_audit_logs (
    id SERIAL PRIMARY KEY,
    actor_user_id INTEGER
        CONSTRAINT admin_audit_logs_actor_user_id_fkey
        REFERENCES users(id) ON DELETE SET NULL,
    action VARCHAR(60) NOT NULL,
    target_type VARCHAR(40),
    target_id VARCHAR(60),
    ip_address VARCHAR(45),
    user_agent TEXT,
    metadata JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_actor_created
    ON admin_audit_logs (actor_user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_action_created
    ON admin_audit_logs (action, created_at);
`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
DROP INDEX IF EXISTS idx_admin_audit_logs_action_created;
DROP INDEX IF EXISTS idx_admin_audit_logs_actor_created;
DROP TABLE IF EXISTS admin_audit_logs;

ALTER TABLE users
    DROP COLUMN IF EXISTS temp_password_requested_at,
    DROP COLUMN IF EXISTS temp_password_expires_at,
    DROP COLUMN IF EXISTS password_changed_at;
`);
  }
}
