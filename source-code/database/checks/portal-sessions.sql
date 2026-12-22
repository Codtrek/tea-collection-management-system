-- Read-only check for migration 1794400039000-PortalSessions (Users-Roles-Addendum §4b).
-- Run it on the Azure COPY before the migration, after it, after the revert and after the second
-- run:  psql "$COPY_URL" -f source-code/database/checks/portal-sessions.sql
-- It only reads. The portal_sessions section needs the new table, so before the migration (and
-- after the revert) it is skipped.
--
-- Expected (N = the "waiting" count per role before the migration):
--   before          waiting = N, no_expiry = N, with_expiry = 0;  table absent
--   after the run   waiting = N, no_expiry = 0, with_expiry = N, all within 72 h;  sessions = 0
--   after revert    with_expiry = 0 for these 4 roles (no_expiry = N again);  table absent
--   after 2nd run   the same as after the run
--   other roles (platform admins, owners): every count the same at all four points
--   every "must be 0" column = 0

BEGIN READ ONLY;

\echo '== Portal and agent logins waiting with a temporary password (the 4 roles the migration covers) =='
SELECT role,
       count(*) FILTER (WHERE must_change_password)                                        AS waiting,
       count(*) FILTER (WHERE must_change_password AND temp_password_expires_at IS NULL)   AS no_expiry,
       count(*) FILTER (WHERE temp_password_expires_at IS NOT NULL)                        AS with_expiry,
       count(*) FILTER (WHERE temp_password_expires_at < now())                            AS already_expired,
       min(temp_password_expires_at)                                                       AS earliest_expiry,
       max(temp_password_expires_at)                                                       AS latest_expiry
  FROM users
 WHERE role IN ('factory_admin', 'factory_officer', 'factory_manager', 'collection_agent')
 GROUP BY role
 ORDER BY role;

\echo '== Other roles: must not change at any point (platform admins keep their own 24 h rule) =='
SELECT role,
       count(*)                                                     AS users,
       count(*) FILTER (WHERE must_change_password)                 AS waiting,
       count(*) FILTER (WHERE temp_password_expires_at IS NOT NULL) AS with_expiry
  FROM users
 WHERE role NOT IN ('factory_admin', 'factory_officer', 'factory_manager', 'collection_agent')
 GROUP BY role
 ORDER BY role;

SELECT to_regclass('public.portal_sessions') IS NOT NULL AS has_portal_sessions \gset
\echo '== portal_sessions present? (f before the migration and after the revert, t after a run) =='
\echo has_portal_sessions = :has_portal_sessions

\if :has_portal_sessions
\echo '== After the migration: sessions (0 on a fresh copy: nobody has signed in through the new code) =='
SELECT count(*) AS sessions,
       count(*) FILTER (WHERE ended_at IS NULL) AS open_sessions
  FROM portal_sessions;

\echo '== Must be 0: a waiting portal/agent login still without an expiry =='
SELECT count(*) AS waiting_without_expiry
  FROM users
 WHERE must_change_password
   AND temp_password_expires_at IS NULL
   AND role IN ('factory_admin', 'factory_officer', 'factory_manager', 'collection_agent');

\echo '== Must be 0: an expiry more than 72 hours ahead (the backfill gives exactly 72 h from the run) =='
SELECT count(*) AS expiry_beyond_72h
  FROM users
 WHERE temp_password_expires_at > now() + interval '72 hours'
   AND role IN ('factory_admin', 'factory_officer', 'factory_manager', 'collection_agent');
\else
\echo '(portal_sessions not there: the session and backfill sections run after the migration)'
\echo '== After the revert, must be 0: an expiry left on the 4 roles =='
SELECT count(*) AS expiry_left_after_revert
  FROM users
 WHERE temp_password_expires_at IS NOT NULL
   AND role IN ('factory_admin', 'factory_officer', 'factory_manager', 'collection_agent');
\endif

\echo '== Migration row (present after a run, absent before and after the revert) =='
SELECT id, name FROM migrations WHERE name = 'PortalSessions1794400039000';

ROLLBACK;
