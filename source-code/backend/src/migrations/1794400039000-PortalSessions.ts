import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * System Settings Part 2 (Users-Roles-Addendum §4b).
 *
 * - `portal_sessions`: one row per factory-portal sign-in, for the server-enforced idle timeout.
 *   The id is made by the app (crypto.randomUUID), so there is no DB default.
 * - Temporary passwords now expire (`security.tempPasswordHours`, default 72). Portal and agent
 *   logins already waiting with a temporary password but no expiry get one: 72 hours from this
 *   migration, so none lives forever. Platform admins (SUPER_ADMIN / PLATFORM_ADMIN) keep their
 *   own fixed 24-hour rule and are not touched.
 *
 * Independent of 1794400038000 (Routes): neither touches the other's tables, so they can run
 * in either order.
 *
 * Down: drops the table, and clears `temp_password_expires_at` for the same portal and agent
 * roles. Before this migration nothing set it for them (only platform admins use it), so that
 * is exactly the earlier state.
 */
export class PortalSessions1794400039000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
CREATE TABLE portal_sessions (
    id UUID PRIMARY KEY,
    user_id INTEGER NOT NULL
        CONSTRAINT portal_sessions_user_id_fkey
        REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL,
    last_active_at TIMESTAMPTZ NOT NULL,
    ended_at TIMESTAMPTZ,
    end_reason VARCHAR(20),
    CONSTRAINT portal_sessions_end_reason_check CHECK (
        end_reason IS NULL
        OR end_reason IN ('idle', 'logout', 'password_changed', 'password_reset')
    )
);

CREATE INDEX idx_portal_sessions_user ON portal_sessions (user_id);

UPDATE users
   SET temp_password_expires_at = now() + interval '72 hours'
 WHERE must_change_password = true
   AND temp_password_expires_at IS NULL
   AND role IN ('factory_admin', 'factory_officer', 'factory_manager', 'collection_agent');
`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
UPDATE users
   SET temp_password_expires_at = NULL
 WHERE role IN ('factory_admin', 'factory_officer', 'factory_manager', 'collection_agent');

DROP TABLE IF EXISTS portal_sessions;
`);
  }
}
