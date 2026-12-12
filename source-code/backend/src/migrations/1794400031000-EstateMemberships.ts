import type { MigrationInterface, QueryRunner } from 'typeorm';

const NOTIFICATION_TYPES = [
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
];

const typeCheck = (types: string[]) => `
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check CHECK (type IN (${types
  .map((t) => `'${t}'`)
  .join(', ')}));
`;

/**
 * Multi-Factory-Addendum §4–§5, step 3: estate–factory links (memberships).
 *
 * - `estate_factory_memberships`: one row per request. At most one pending / approved / suspended
 *   row per estate and factory (`uq_membership_live`); a supplier number is never reused within a
 *   factory (`uq_membership_supplier_no`); the route must be a route of the SAME factory (the
 *   composite FK onto `routes (id, factory_id)`, which is why `routes` gains that unique key).
 * - Backfill: every estate that has a route today becomes a link of its route's factory, with the
 *   same route and payout, and its estate number as supplier number (EST-0007 → 0007), so nothing
 *   changes for current owners: APPROVED if the estate is active, SUSPENDED if it was deactivated.
 *   Estates with no route get no link (they ask to join like a new estate).
 * - `estateMemberships` permission (Officer / Manager approve, Administrator view: a separated
 *   duty), the 14-day waiting period after a rejection (`system_settings`), and the owner's
 *   `membership_decision` notification type.
 *
 * Idempotent: a re-run changes nothing, and never overwrites a permission or setting the factory
 * has since changed.
 */
export class EstateMemberships1794400031000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
-- added only when missing: on a re-run the memberships FK already depends on it
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'routes_id_factory_id_key'
                    AND conrelid = 'routes'::regclass) THEN
    ALTER TABLE routes ADD CONSTRAINT routes_id_factory_id_key UNIQUE (id, factory_id);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS estate_factory_memberships (
    id              SERIAL PRIMARY KEY,
    estate_id       INTEGER NOT NULL
                    CONSTRAINT estate_factory_memberships_estate_id_fkey REFERENCES estates(id),
    factory_id      INTEGER NOT NULL
                    CONSTRAINT estate_factory_memberships_factory_id_fkey REFERENCES factories(id),
    status          VARCHAR(10) NOT NULL,
    route_id        INTEGER,
    supplier_no     VARCHAR(20),
    payout_method   VARCHAR(10),
    requested_by    INTEGER
                    CONSTRAINT estate_factory_memberships_requested_by_fkey REFERENCES users(id),
    requested_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    decided_by      INTEGER
                    CONSTRAINT estate_factory_memberships_decided_by_fkey REFERENCES users(id),
    decided_by_name VARCHAR(100),
    decided_at      TIMESTAMPTZ,
    decision_reason TEXT,
    reapply_after   TIMESTAMPTZ,
    CONSTRAINT estate_factory_memberships_route_fkey
        FOREIGN KEY (route_id, factory_id) REFERENCES routes(id, factory_id),
    CONSTRAINT estate_factory_memberships_status_check
        CHECK (status IN ('pending', 'approved', 'rejected', 'left', 'suspended')),
    CONSTRAINT estate_factory_memberships_payout_check
        CHECK (payout_method IS NULL OR payout_method IN ('bank', 'cash')),
    CONSTRAINT estate_factory_memberships_terms_check
        CHECK (status NOT IN ('approved', 'suspended')
               OR (route_id IS NOT NULL AND supplier_no IS NOT NULL AND payout_method IS NOT NULL)),
    CONSTRAINT estate_factory_memberships_reason_check
        CHECK (status <> 'rejected' OR length(btrim(coalesce(decision_reason, ''))) > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_membership_live
    ON estate_factory_memberships (estate_id, factory_id)
    WHERE status IN ('pending', 'approved', 'suspended');
CREATE UNIQUE INDEX IF NOT EXISTS uq_membership_supplier_no
    ON estate_factory_memberships (factory_id, supplier_no)
    WHERE supplier_no IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_membership_factory_status
    ON estate_factory_memberships (factory_id, status);
CREATE INDEX IF NOT EXISTS idx_membership_estate
    ON estate_factory_memberships (estate_id);
`);

    // Today's estates keep working exactly as they do: each routed estate is an approved link.
    // An inactive (deactivated) estate keeps its route, number and history but is a SUSPENDED link:
    // still listed in the portal, never able to request collection or to ask the factory again.
    await queryRunner.query(`
INSERT INTO estate_factory_memberships
    (estate_id, factory_id, status, route_id, supplier_no, payout_method,
     requested_at, decided_at, decided_by_name)
SELECT e.id, r.factory_id,
       CASE WHEN e.status = 'active' THEN 'approved' ELSE 'suspended' END,
       e.route_id, LPAD(e.id::text, 4, '0'), e.payment_method,
       COALESCE(e.registered_on::timestamptz, e.created_at, now()), now(),
       CASE WHEN e.status = 'active' THEN 'Migration (existing supplier)'
            ELSE 'Migration (inactive estate)' END
  FROM estates e
  JOIN routes r ON r.id = e.route_id
 WHERE NOT EXISTS (
       SELECT 1 FROM estate_factory_memberships m
        WHERE m.estate_id = e.id AND m.factory_id = r.factory_id);
`);

    await queryRunner.query(`
INSERT INTO role_permissions (role, module, level) VALUES
    ('Administrator',    'estateMemberships', 'view'),
    ('Manager',          'estateMemberships', 'approve'),
    ('Officer',          'estateMemberships', 'approve'),
    ('ReceivingOfficer', 'estateMemberships', 'none')
ON CONFLICT (role, module) DO NOTHING;

INSERT INTO system_settings (key, value, updated_by)
VALUES ('estateMemberships', '{"reapplyWaitDays": 14}', 'Migration')
ON CONFLICT (key) DO NOTHING;
`);

    await queryRunner.query(
      typeCheck([...NOTIFICATION_TYPES, 'membership_decision']),
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM notifications WHERE type = 'membership_decision'`,
    );
    await queryRunner.query(typeCheck(NOTIFICATION_TYPES));
    await queryRunner.query(`
DELETE FROM system_settings WHERE key = 'estateMemberships';
DELETE FROM role_permissions WHERE module = 'estateMemberships';
DROP TABLE IF EXISTS estate_factory_memberships;
ALTER TABLE routes DROP CONSTRAINT IF EXISTS routes_id_factory_id_key;
`);
  }
}
