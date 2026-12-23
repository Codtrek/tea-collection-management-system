import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Routes-Addendum: factories manage their own collection routes.
 *
 * - `routes` gains a code (unique per factory), an area, a status (active | archived) and who made
 *   it. Existing ids are kept. Code backfill: "R" + the first number in the name ("Route 2" → R2),
 *   else "R" + id; a duplicate inside a factory gets "-<id>" added. Codes can be edited later.
 * - `estates.route_stop_order`: the visiting order on the estate's route (1..n). The estate keeps
 *   its single `route_id`, so an estate is on at most one route by construction. Backfilled 1..n
 *   per route in estate-id order (registration order) — the factory reviews it in the editor.
 * - `route_assignments` (Dispatch's existing primary/cover history, reused as the one store of
 *   who runs a route) gains `factory_id`, backfilled from its route and tied to it by a composite
 *   FK, plus the signed-in user who made the row. No rows are added: the existing rows already
 *   hold the real history with their real dates.
 * - `route_pending_stop_changes`: a stop change made while one of its routes is collecting today
 *   waits here until tomorrow.
 * - `settlements.route_id / route_name`: the route a settlement belongs to, frozen when it is
 *   processed, so moving an estate later never changes an old settlement. Backfilled from the
 *   estate's CURRENT route: the best data available, since settlements never stored a route
 *   before and no estate has ever been moved between routes. Only these two columns are written:
 *   no amount is read, recalculated or changed.
 * - `role_permissions`: the new `routes` key (Administrator and Manager approve, Officer view).
 *
 * (init.sql, which mirrored this change, was removed on 2026-12-23.)
 */
export class RoutesManagement1794400038000 implements MigrationInterface {
  name = 'RoutesManagement1794400038000';

  async up(queryRunner: QueryRunner): Promise<void> {
    // ── routes ─────────────────────────────────────────────────────────────────────────────
    await queryRunner.query(`
ALTER TABLE routes ADD COLUMN code VARCHAR(20);
ALTER TABLE routes ADD COLUMN area TEXT;
ALTER TABLE routes ADD COLUMN status VARCHAR(10) NOT NULL DEFAULT 'active';
ALTER TABLE routes ADD COLUMN created_by_user_id INTEGER;
ALTER TABLE routes ADD COLUMN created_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE routes ADD COLUMN archived_at TIMESTAMPTZ;

UPDATE routes
   SET code = 'R' || COALESCE(left(substring(name FROM '[0-9]+'), 8), id::text);
UPDATE routes r
   SET code = r.code || '-' || r.id
 WHERE EXISTS (SELECT 1 FROM routes o
                WHERE o.factory_id = r.factory_id AND o.code = r.code AND o.id < r.id);

ALTER TABLE routes ALTER COLUMN code SET NOT NULL;
ALTER TABLE routes ADD CONSTRAINT routes_status_check CHECK (status IN ('active', 'archived'));
ALTER TABLE routes ADD CONSTRAINT routes_code_format_check CHECK (code ~ '^[A-Z0-9-]{1,20}$');
ALTER TABLE routes ADD CONSTRAINT routes_archived_check
    CHECK ((status = 'archived') = (archived_at IS NOT NULL));
ALTER TABLE routes ADD CONSTRAINT uq_routes_factory_code UNIQUE (factory_id, code);
ALTER TABLE routes ADD CONSTRAINT routes_created_by_user_id_fkey
    FOREIGN KEY (created_by_user_id) REFERENCES users(id);
`);

    // ── estates: stop order ────────────────────────────────────────────────────────────────
    await queryRunner.query(`
ALTER TABLE estates ADD COLUMN route_stop_order INTEGER;

UPDATE estates e
   SET route_stop_order = o.n
  FROM (SELECT id, row_number() OVER (PARTITION BY route_id ORDER BY id) AS n
          FROM estates WHERE route_id IS NOT NULL) o
 WHERE o.id = e.id;

ALTER TABLE estates ADD CONSTRAINT estates_route_stop_check CHECK (
    (route_id IS NULL AND route_stop_order IS NULL)
 OR (route_id IS NOT NULL AND route_stop_order >= 1));
CREATE UNIQUE INDEX uq_estates_route_stop
    ON estates (route_id, route_stop_order) WHERE route_id IS NOT NULL;
`);

    // ── route_assignments: factory + who ───────────────────────────────────────────────────
    await queryRunner.query(`
ALTER TABLE route_assignments ADD COLUMN factory_id INTEGER;
ALTER TABLE route_assignments ADD COLUMN created_by_user_id INTEGER;

UPDATE route_assignments a SET factory_id = r.factory_id FROM routes r WHERE r.id = a.route_id;

ALTER TABLE route_assignments ALTER COLUMN factory_id SET NOT NULL;
ALTER TABLE route_assignments ADD CONSTRAINT route_assignments_route_factory_fkey
    FOREIGN KEY (route_id, factory_id) REFERENCES routes(id, factory_id);
ALTER TABLE route_assignments ADD CONSTRAINT route_assignments_created_by_user_id_fkey
    FOREIGN KEY (created_by_user_id) REFERENCES users(id);
CREATE INDEX idx_route_assignments_agent_history
    ON route_assignments (agent_id, type, valid_from);
`);

    // ── scheduled stop changes ─────────────────────────────────────────────────────────────
    await queryRunner.query(`
CREATE TABLE route_pending_stop_changes (
    id                 SERIAL PRIMARY KEY,
    factory_id         INTEGER      NOT NULL,
    change_group       UUID         NOT NULL,
    route_id           INTEGER      NOT NULL,
    estate_ids         INTEGER[]    NOT NULL,
    effective_date     DATE         NOT NULL,
    reason             TEXT,
    created_by_user_id INTEGER,
    created_by_name    VARCHAR(100) NOT NULL,
    created_at         TIMESTAMPTZ  NOT NULL DEFAULT now(),
    status             VARCHAR(10)  NOT NULL DEFAULT 'pending',
    resolved_at        TIMESTAMPTZ,
    cancel_note        TEXT,
    CONSTRAINT route_pending_stop_changes_status_check
        CHECK (status IN ('pending', 'applied', 'cancelled')),
    CONSTRAINT route_pending_stop_changes_route_fkey
        FOREIGN KEY (route_id, factory_id) REFERENCES routes(id, factory_id),
    CONSTRAINT route_pending_stop_changes_created_by_user_id_fkey
        FOREIGN KEY (created_by_user_id) REFERENCES users(id)
);
CREATE UNIQUE INDEX uq_route_pending_stop_change
    ON route_pending_stop_changes (route_id) WHERE status = 'pending';
CREATE INDEX idx_route_pending_stop_changes_due
    ON route_pending_stop_changes (status, effective_date);
`);

    // ── settlements: route snapshot (route columns only; amounts untouched) ────────────────
    await queryRunner.query(`
ALTER TABLE settlements ADD COLUMN route_id INTEGER;
ALTER TABLE settlements ADD COLUMN route_name VARCHAR(100);
ALTER TABLE settlements ADD CONSTRAINT settlements_route_id_fkey
    FOREIGN KEY (route_id) REFERENCES routes(id);

UPDATE settlements s
   SET route_id = e.route_id,
       route_name = COALESCE(e.route_name, r.name)
  FROM estates e
  LEFT JOIN routes r ON r.id = e.route_id
 WHERE e.id = s.estate_id AND e.route_id IS NOT NULL;
`);

    // ── permission key ─────────────────────────────────────────────────────────────────────
    await queryRunner.query(`
INSERT INTO role_permissions (role, module, level) VALUES
    ('Administrator',    'routes', 'approve'),
    ('Manager',          'routes', 'approve'),
    ('Officer',          'routes', 'view'),
    ('ReceivingOfficer', 'routes', 'none')
ON CONFLICT (role, module) DO NOTHING;
`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
DELETE FROM role_permissions WHERE module = 'routes';

ALTER TABLE settlements DROP CONSTRAINT IF EXISTS settlements_route_id_fkey;
ALTER TABLE settlements DROP COLUMN IF EXISTS route_name;
ALTER TABLE settlements DROP COLUMN IF EXISTS route_id;

DROP TABLE IF EXISTS route_pending_stop_changes;

DROP INDEX IF EXISTS idx_route_assignments_agent_history;
ALTER TABLE route_assignments DROP CONSTRAINT IF EXISTS route_assignments_created_by_user_id_fkey;
ALTER TABLE route_assignments DROP CONSTRAINT IF EXISTS route_assignments_route_factory_fkey;
ALTER TABLE route_assignments DROP COLUMN IF EXISTS created_by_user_id;
ALTER TABLE route_assignments DROP COLUMN IF EXISTS factory_id;

DROP INDEX IF EXISTS uq_estates_route_stop;
ALTER TABLE estates DROP CONSTRAINT IF EXISTS estates_route_stop_check;
ALTER TABLE estates DROP COLUMN IF EXISTS route_stop_order;

ALTER TABLE routes DROP CONSTRAINT IF EXISTS routes_created_by_user_id_fkey;
ALTER TABLE routes DROP CONSTRAINT IF EXISTS uq_routes_factory_code;
ALTER TABLE routes DROP CONSTRAINT IF EXISTS routes_archived_check;
ALTER TABLE routes DROP CONSTRAINT IF EXISTS routes_code_format_check;
ALTER TABLE routes DROP CONSTRAINT IF EXISTS routes_status_check;
ALTER TABLE routes DROP COLUMN IF EXISTS archived_at;
ALTER TABLE routes DROP COLUMN IF EXISTS created_at;
ALTER TABLE routes DROP COLUMN IF EXISTS created_by_user_id;
ALTER TABLE routes DROP COLUMN IF EXISTS status;
ALTER TABLE routes DROP COLUMN IF EXISTS area;
ALTER TABLE routes DROP COLUMN IF EXISTS code;
`);
  }
}
