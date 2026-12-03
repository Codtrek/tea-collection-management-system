-- Estate-owner registration verification (migration 1794400029000): the counts the Azure-copy
-- test reports. READ-ONLY. Run with psql BEFORE and AFTER `npm run migration:run`; it works on
-- both (the verified-owner section only runs once the migration's columns exist).
--
--   psql "<scratch copy URL>" -X -f docs/runbooks/owner-verification-counts.sql

\echo '== estate owners =='
SELECT count(*) AS owners_total FROM tea_estate_owners;
SELECT count(*) AS owners_without_login
  FROM tea_estate_owners o LEFT JOIN users u ON u.id = o.user_id
 WHERE u.id IS NULL;

\echo '== estate-owner logins by status (pending and rejected must be 0 right after the migration) =='
SELECT u.status, count(*) AS logins
  FROM users u
 WHERE u.role = 'estate_owner'
 GROUP BY u.status
 ORDER BY u.status;

\echo '== allowed users.status values =='
SELECT pg_get_constraintdef(oid) AS users_status_check
  FROM pg_constraint
 WHERE conname = 'users_status_check' AND conrelid = 'users'::regclass;

SELECT EXISTS (
  SELECT 1 FROM information_schema.columns
   WHERE table_name = 'tea_estate_owners' AND column_name = 'verified_at'
) AS migrated \gset

\if :migrated
\echo '== after the migration: every existing owner must be verified =='
SELECT count(*) FILTER (WHERE verified_at IS NOT NULL) AS owners_verified,
       count(*) FILTER (WHERE verified_at IS NULL)     AS owners_not_verified,
       count(*) FILTER (WHERE verified_by = 'Existing owner (verified by migration)')
                                                       AS verified_by_migration,
       count(*) FILTER (WHERE self_registered)         AS self_registered
  FROM tea_estate_owners;
\else
\echo '(not migrated yet: no verification columns)'
\endif
