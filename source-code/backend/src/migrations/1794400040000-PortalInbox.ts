import type { MigrationInterface, QueryRunner } from 'typeorm';

/** The type CHECK as 1794400031000 (EstateMemberships) left it. */
const BEFORE = [
  'delivery_confirmation',
  'otp',
  'complaint',
  'fertilizer_approval',
  'payment_update',
  'collection_complete',
  'no_agents',
  'cover_request',
  'cover_response',
  'missed_checkin',
  'route_reassigned',
  'exception_request',
  'delivery_graded',
  'grade_correction',
  'fertilizer_update',
  'holiday_declared',
  'holiday_request',
  'holiday_cancelled',
  'membership_decision',
];

/** The portal inbox's types (backend/src/inbox/inbox-types.ts, PORTAL_INBOX_TYPES). */
const INBOX = [
  'advance_decided',
  'advance_reschedule_decided',
  'estate_advance_reschedule_decided',
  'pay_change_decided',
  'holiday_request_decided',
  'holiday_changed',
  'payroll_processed',
  'settlement_processed',
  'grade_correction_decided',
];

const typeCheck = (types: string[]) => `
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check CHECK (type IN (${types
  .map((t) => `'${t}'`)
  .join(', ')}));
`;

/**
 * System Settings Part 2, PR 3: the portal inbox.
 *
 * Reuses `notifications` (no new table): agents' and estate owners' rows keep working as before,
 * because their apps read by their own user_id and none of the new columns is set for them.
 * - `factory_id`: the recipient's factory, set only on portal inbox rows. The inbox reads
 *   `user_id = me AND factory_id = my factory`. No backfill: no portal screen read this table
 *   before, and the old rows (agent app, owner app, the holiday alerts that went to every
 *   factory's administrators) are not inbox items.
 * - `read_at`: when the recipient opened it.
 * - `reference_key`: what it points at, as text (salary advance ids are strings).
 * - A partial index for the inbox list.
 * - The nine inbox types join the type CHECK.
 * - `grade_correction_requests.requested_by_user_id`, so a correction's decision reaches whoever
 *   asked. Existing requests keep NULL: never guessed from the stored name, never notified.
 *
 * Down: DELETES the rows of the nine inbox types first (the old CHECK refuses them, and nothing
 * reads them once the inbox is gone, the same as 1794400031000 does for membership_decision),
 * then restores the CHECK and drops the index and columns. Agents' and owners' rows stay.
 */
export class PortalInbox1794400040000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
ALTER TABLE notifications
    ADD COLUMN factory_id INTEGER
        CONSTRAINT notifications_factory_id_fkey
        REFERENCES factories(id) ON DELETE CASCADE,
    ADD COLUMN read_at TIMESTAMPTZ,
    ADD COLUMN reference_key VARCHAR(50);

CREATE INDEX idx_notifications_inbox
    ON notifications (user_id, factory_id, created_at)
    WHERE factory_id IS NOT NULL;

ALTER TABLE grade_correction_requests
    ADD COLUMN requested_by_user_id INTEGER
        CONSTRAINT grade_correction_requests_requested_by_user_id_fkey
        REFERENCES users(id) ON DELETE SET NULL;
`);
    await queryRunner.query(typeCheck([...BEFORE, ...INBOX]));
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM notifications WHERE type IN (${INBOX.map((t) => `'${t}'`).join(', ')})`,
    );
    await queryRunner.query(typeCheck(BEFORE));
    await queryRunner.query(`
ALTER TABLE grade_correction_requests DROP COLUMN IF EXISTS requested_by_user_id;
DROP INDEX IF EXISTS idx_notifications_inbox;
ALTER TABLE notifications
    DROP COLUMN IF EXISTS reference_key,
    DROP COLUMN IF EXISTS read_at,
    DROP COLUMN IF EXISTS factory_id;
`);
  }
}
