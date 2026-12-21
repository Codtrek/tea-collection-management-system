-- Read-only check for migration 1794400038000-RoutesManagement (Routes-Addendum).
-- Run it on the Azure COPY before the migration, after it, after the revert and after the second
-- run:  psql "$COPY_URL" -f source-code/database/checks/routes-backfill.sql
-- It only reads and returns counts. The second block needs the new columns, so before the
-- migration (and after the revert) it is skipped.
--
-- Expected: every column in both "must be 0" blocks = 0, before and after.

\echo '== Sizes (for comparing runs; not errors) =='
SELECT (SELECT count(*) FROM routes)                                   AS routes,
       (SELECT count(*) FROM estates WHERE route_id IS NOT NULL)       AS estates_on_a_route,
       (SELECT count(*) FROM estates WHERE route_id IS NULL)           AS estates_without_route,
       (SELECT count(*) FROM route_assignments)                        AS assignments,
       (SELECT count(*) FROM settlements)                              AS settlements;

\echo '== Must all be 0 (any schema version) =='
SELECT
  -- every route belongs to a factory
  (SELECT count(*) FROM routes WHERE factory_id IS NULL)                                AS routes_without_factory,
  -- an approved or suspended supplier with no route ("on 0 routes")
  (SELECT count(DISTINCT e.id)
     FROM estates e
     JOIN estate_factory_memberships m ON m.estate_id = e.id
    WHERE m.status IN ('approved', 'suspended') AND e.route_id IS NULL)                 AS linked_estates_on_0_routes,
  -- an estate's route disagrees with its link's route, or is another factory's route
  -- (the closest thing to "on more than one route": the estate row holds a single route_id)
  (SELECT count(DISTINCT e.id)
     FROM estates e
     JOIN estate_factory_memberships m ON m.estate_id = e.id
                                       AND m.status IN ('approved', 'suspended')
     JOIN routes r ON r.id = e.route_id
    WHERE m.route_id IS DISTINCT FROM e.route_id OR r.factory_id <> m.factory_id)      AS estates_route_mismatch,
  -- more than one open primary (PERMANENT) agent on a route
  (SELECT count(*) FROM (
     SELECT route_id FROM route_assignments
      WHERE type = 'PERMANENT' AND status = 'ACTIVE' AND valid_to IS NULL
      GROUP BY route_id HAVING count(*) > 1) x)                                         AS routes_with_2_open_primaries,
  -- an agent whose open primary routes share a collection weekday
  (SELECT count(DISTINCT a.agent_id)
     FROM route_assignments a
     JOIN route_assignments b ON b.agent_id = a.agent_id AND b.route_id > a.route_id
     JOIN route_schedule_weekdays wa ON wa.route_id = a.route_id
     JOIN route_schedule_weekdays wb ON wb.route_id = b.route_id AND wb.weekday = wa.weekday
    WHERE a.type = 'PERMANENT' AND a.status = 'ACTIVE' AND a.valid_to IS NULL
      AND b.type = 'PERMANENT' AND b.status = 'ACTIVE' AND b.valid_to IS NULL)          AS agents_with_weekday_clash;

SELECT EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_name = 'routes' AND column_name = 'code') AS has_route_code
\gset
\if :has_route_code
\echo '== After the migration: must all be 0 =='
SELECT
  (SELECT count(*) FROM routes WHERE code IS NULL OR code = '')                         AS routes_without_code,
  (SELECT count(*) FROM (SELECT factory_id, code FROM routes
                          GROUP BY factory_id, code HAVING count(*) > 1) x)             AS duplicate_codes_in_a_factory,
  (SELECT count(*) FROM estates
    WHERE (route_id IS NULL) <> (route_stop_order IS NULL))                             AS estates_stop_order_mismatch,
  (SELECT count(*) FROM (SELECT route_id, route_stop_order FROM estates
                          WHERE route_id IS NOT NULL
                          GROUP BY route_id, route_stop_order HAVING count(*) > 1) x)   AS duplicate_stop_orders,
  (SELECT count(*) FROM route_assignments a JOIN routes r ON r.id = a.route_id
    WHERE a.factory_id IS DISTINCT FROM r.factory_id)                                  AS assignments_wrong_factory,
  -- settlements: the route snapshot (backfilled from the estate's route at migration time)
  (SELECT count(*) FROM settlements s JOIN estates e ON e.id = s.estate_id
    WHERE e.route_id IS NOT NULL AND s.route_id IS NULL)                                AS settlements_without_route_snapshot,
  (SELECT count(*) FROM settlements s
    WHERE s.status IN ('processed', 'legacy')
      AND EXISTS (SELECT 1 FROM tea_collection_records d
                   WHERE d.settlement_id = s.id
                     AND d.route_id IS DISTINCT FROM s.route_id))                       AS settled_snapshot_differs_from_deliveries;

\echo '== After the migration: the new permission key (expect 4 rows) =='
SELECT count(*) AS routes_permission_rows FROM role_permissions WHERE module = 'routes';
\else
\echo '(new columns not present: the post-migration block is skipped)'
\endif
