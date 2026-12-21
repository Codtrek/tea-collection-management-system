-- Read-only check for migration 1794400037000-CollectionRequestFactory (Multi-Factory-Addendum §4).
-- Run it on the Azure COPY before the migration, after it, after the revert and after the second
-- run:  psql "$COPY_URL" -f source-code/database/checks/collection-request-factory.sql
-- It only reads. The factory sections need the new column, so before the migration they are skipped.
--
-- Expected after the migration:
--   requests            = the same number as before
--   with_factory        = requests whose estate has an approved or suspended link, or a route
--   every "must be 0" column = 0

\echo '== Collection requests (same before and after) =='
SELECT count(*)                                   AS requests,
       count(*) FILTER (WHERE status = 'open')    AS open,
       count(*) FILTER (WHERE status = 'cancelled') AS cancelled
  FROM tea_collection_requests;

\echo '== Requests whose estate has no approved/suspended link and no route (stay NULL; expected 0) =='
SELECT count(*) AS requests_with_no_factory_to_name
  FROM tea_collection_requests r
  JOIN estates e ON e.id = r.estate_id
 WHERE e.route_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM estate_factory_memberships m
                    WHERE m.estate_id = r.estate_id AND m.status IN ('approved', 'suspended'));

SELECT EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_name = 'tea_collection_requests' AND column_name = 'factory_id')
       AS has_factory_column \gset

\if :has_factory_column
\echo '== After the migration: factory named on each request =='
SELECT count(*)                                       AS requests,
       count(*) FILTER (WHERE factory_id IS NOT NULL) AS with_factory,
       count(*) FILTER (WHERE factory_id IS NULL)     AS without_factory
  FROM tea_collection_requests;

\echo '== Must be 0: a request naming a factory the estate neither links to nor has a route with =='
SELECT count(*) AS factory_without_link
  FROM tea_collection_requests r
  JOIN estates e ON e.id = r.estate_id
  LEFT JOIN routes rt ON rt.id = e.route_id
 WHERE r.factory_id IS NOT NULL
   AND r.factory_id IS DISTINCT FROM rt.factory_id
   AND NOT EXISTS (SELECT 1 FROM estate_factory_memberships m
                    WHERE m.estate_id = r.estate_id
                      AND m.factory_id = r.factory_id
                      AND m.status IN ('approved', 'suspended'));

\echo '== Must be 0: a request left without a factory although its estate has a link or a route =='
SELECT count(*) AS missed_backfill
  FROM tea_collection_requests r
  JOIN estates e ON e.id = r.estate_id
 WHERE r.factory_id IS NULL
   AND (e.route_id IS NOT NULL
        OR EXISTS (SELECT 1 FROM estate_factory_memberships m
                    WHERE m.estate_id = r.estate_id AND m.status IN ('approved', 'suspended')));
\else
\echo '(factory_id not there yet: the factory sections run after the migration)'
\endif
