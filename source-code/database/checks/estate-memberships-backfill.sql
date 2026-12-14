-- Read-only check for migration 1794400031000-EstateMemberships (Multi-Factory-Addendum §4–§5).
-- Run it on the Azure COPY before the migration, after it, after the revert and after the second
-- run:  psql "$COPY_URL" -f source-code/database/checks/estate-memberships-backfill.sql
-- It only reads. The link sections need the table, so before the migration they are skipped.
--
-- Expected after the migration:
--   approved links  = active estates with a route
--   suspended links = inactive estates with a route (deactivated: listed, no collections)
--   estates with no route: no link (their owners ask to join, like a new estate)
--   every "must be 0" column = 0

\echo '== Estates (same before and after) =='
SELECT count(*)                                                        AS estates,
       count(*) FILTER (WHERE route_id IS NOT NULL)                    AS with_route,
       count(*) FILTER (WHERE route_id IS NULL)                        AS without_route,
       count(*) FILTER (WHERE status = 'active' AND route_id IS NOT NULL)   AS active_with_route,
       count(*) FILTER (WHERE status <> 'active' AND route_id IS NOT NULL)  AS inactive_with_route,
       count(*) FILTER (WHERE status <> 'active' AND route_id IS NULL)      AS inactive_without_route,
       count(*) FILTER (WHERE payment_method = 'bank')                 AS pay_bank,
       count(*) FILTER (WHERE payment_method = 'cash')                 AS pay_cash
  FROM estates;

\echo '== Estates whose owner login is not active (their links follow the ESTATE status) =='
SELECT count(*) AS estates_with_owner_login_not_active
  FROM estates e
  JOIN tea_estate_owners o ON o.id = e.owner_id
  JOIN users u ON u.id = o.user_id
 WHERE u.status <> 'active';

\echo '== Estates with no route (no link after the migration; they must ask to join) =='
SELECT e.id, e.name, e.status, u.status AS owner_login
  FROM estates e
  JOIN tea_estate_owners o ON o.id = e.owner_id
  JOIN users u ON u.id = o.user_id
 WHERE e.route_id IS NULL
 ORDER BY e.id;

SELECT to_regclass('public.estate_factory_memberships') IS NOT NULL AS has_memberships_table
\gset
\if :has_memberships_table
\echo '== Links by status (after: approved = active_with_route, suspended = inactive_with_route) =='
SELECT status, count(*) FROM estate_factory_memberships GROUP BY status ORDER BY status;

\echo '== Must all be 0 =='
SELECT
  (SELECT count(*) FROM estates e
     WHERE e.route_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM estate_factory_memberships m
                        WHERE m.estate_id = e.id AND m.status IN ('approved', 'suspended')))
    AS routed_estates_without_link,
  (SELECT count(*) FROM estates e
     WHERE e.status <> 'active'
       AND EXISTS (SELECT 1 FROM estate_factory_memberships m
                    WHERE m.estate_id = e.id AND m.status = 'approved'))
    AS inactive_estate_with_approved_link,
  (SELECT count(*) FROM estates e
     WHERE e.status = 'active' AND e.route_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM estate_factory_memberships m
                        WHERE m.estate_id = e.id AND m.status = 'approved'))
    AS active_routed_estate_not_approved,
  (SELECT count(*) FROM estate_factory_memberships m JOIN estates e ON e.id = m.estate_id
     WHERE m.status IN ('approved', 'suspended') AND m.route_id IS DISTINCT FROM e.route_id)
    AS link_route_differs,
  (SELECT count(*) FROM estate_factory_memberships m JOIN estates e ON e.id = m.estate_id
     WHERE m.status IN ('approved', 'suspended') AND m.payout_method IS DISTINCT FROM e.payment_method)
    AS link_payout_differs,
  (SELECT count(*) FROM estate_factory_memberships m JOIN routes r ON r.id = m.route_id
     WHERE m.factory_id <> r.factory_id)
    AS link_factory_differs_from_route,
  (SELECT count(*) FROM (SELECT factory_id, supplier_no FROM estate_factory_memberships
                          WHERE supplier_no IS NOT NULL
                          GROUP BY factory_id, supplier_no HAVING count(*) > 1) d)
    AS duplicate_supplier_numbers,
  (SELECT count(*) FROM estate_factory_memberships m JOIN estates e ON e.id = m.estate_id
     WHERE m.status IN ('approved', 'suspended') AND e.route_id IS NULL)
    AS unrouted_estate_with_link;

\echo '== Join requests made since (0 straight after the migration; real requests later) =='
SELECT count(*) FILTER (WHERE status = 'pending')  AS pending_links,
       count(*) FILTER (WHERE status = 'rejected') AS rejected_links
  FROM estate_factory_memberships;

\echo '== Permission rows (Administrator view, Manager approve, Officer approve, ReceivingOfficer none) =='
SELECT role, level FROM role_permissions WHERE module = 'estateMemberships' ORDER BY role;

\echo '== Waiting-period setting (reapplyWaitDays 14) =='
SELECT value FROM system_settings WHERE key = 'estateMemberships';
\else
\echo '(no memberships table: the migration has not run, or was reverted)'
SELECT count(*) AS permission_rows FROM role_permissions WHERE module = 'estateMemberships';
SELECT count(*) AS setting_rows FROM system_settings WHERE key = 'estateMemberships';
\endif
