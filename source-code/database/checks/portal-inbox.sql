-- Read-only check for migration 1794400040000-PortalInbox (System Settings Part 2, PR 3).
-- Run it on the Azure COPY before the migration, after it, after the revert and after the second
-- run:  psql "$COPY_URL" -f source-code/database/checks/portal-inbox.sql
-- It only reads, and prints counts only (no names, titles or bodies).
-- Using pgAdmin? Run portal-inbox-pgadmin.sql instead: the same checks as one SELECT, one result table.
--
-- Expected:
--   notifications by type and by kind of recipient: the SAME counts at all four points (on a
--     fresh copy nobody has used the new code, so no inbox-type rows exist to be removed by down)
--   grade_correction_requests: the same total at all four points
--   after a run (and the 2nd):  new columns present; every new column NULL on every existing row
--     (no backfill): with_factory = 0, read_at_set = 0, reference_key_set = 0,
--     requester_id_set = 0; inbox_type_rows = 0; the index and the CHECK list the 9 new types
--   before / after the revert:  the columns, the index and the 9 types are absent
--   every "must be 0" column = 0

BEGIN READ ONLY;

\echo '== notifications by type (must be the same at all four points) =='
SELECT type, count(*) AS rows
  FROM notifications
 GROUP BY type
 ORDER BY type;

\echo '== notifications by kind of recipient (must be the same at all four points) =='
SELECT CASE
         WHEN u.role IN ('factory_admin', 'factory_officer', 'factory_manager') THEN 'portal staff'
         WHEN u.role = 'collection_agent' THEN 'agent'
         WHEN u.role IN ('estate_owner', 'estate_manager') THEN 'estate owner / manager'
         ELSE 'other'
       END AS recipient,
       count(*) AS rows,
       count(*) FILTER (WHERE n.is_read) AS read
  FROM notifications n
  LEFT JOIN users u ON u.id = n.user_id
 GROUP BY 1
 ORDER BY 1;

\echo '== grade_correction_requests (the total must be the same at all four points) =='
SELECT count(*) AS requests,
       count(*) FILTER (WHERE status = 'pending') AS pending
  FROM grade_correction_requests;

SELECT EXISTS (
         SELECT 1 FROM information_schema.columns
          WHERE table_name = 'notifications' AND column_name = 'factory_id'
       ) AS has_inbox \gset
\echo '== inbox columns present? (f before the migration and after the revert, t after a run) =='
\echo has_inbox = :has_inbox

\if :has_inbox
\echo '== After the migration: every new column is NULL on existing rows (no backfill) — all must be 0 =='
SELECT count(*) FILTER (WHERE factory_id IS NOT NULL)    AS with_factory,
       count(*) FILTER (WHERE read_at IS NOT NULL)       AS read_at_set,
       count(*) FILTER (WHERE reference_key IS NOT NULL) AS reference_key_set,
       count(*) FILTER (WHERE type IN ('advance_decided', 'advance_reschedule_decided',
                                       'estate_advance_reschedule_decided', 'pay_change_decided',
                                       'holiday_request_decided', 'holiday_changed',
                                       'payroll_processed', 'settlement_processed',
                                       'grade_correction_decided')) AS inbox_type_rows
  FROM notifications;

\echo '== Must be 0: a grade correction request with a requester id (old requests keep NULL) =='
SELECT count(*) AS requester_id_set
  FROM grade_correction_requests
 WHERE requested_by_user_id IS NOT NULL;

\echo '== The inbox index (1 row) and the type CHECK (must list the 9 inbox types: 1) =='
SELECT count(*) AS inbox_index
  FROM pg_indexes
 WHERE tablename = 'notifications' AND indexname = 'idx_notifications_inbox';
SELECT count(*) AS check_has_inbox_types
  FROM pg_constraint
 WHERE conname = 'notifications_type_check'
   AND pg_get_constraintdef(oid) LIKE '%grade_correction_decided%'
   AND pg_get_constraintdef(oid) LIKE '%holiday_changed%';
\else
\echo '(inbox columns not there: before the migration, or after the revert)'
\echo '== Must be 0: the inbox index, or an inbox type in the CHECK, left behind =='
SELECT (SELECT count(*) FROM pg_indexes
         WHERE tablename = 'notifications' AND indexname = 'idx_notifications_inbox') AS index_left,
       (SELECT count(*) FROM pg_constraint
         WHERE conname = 'notifications_type_check'
           AND pg_get_constraintdef(oid) LIKE '%holiday_changed%') AS inbox_types_left,
       (SELECT count(*) FROM information_schema.columns
         WHERE table_name = 'grade_correction_requests'
           AND column_name = 'requested_by_user_id') AS requester_column_left;
\endif

\echo '== Migration row (present after a run, absent before and after the revert) =='
SELECT id, name FROM migrations WHERE name = 'PortalInbox1794400040000';

ROLLBACK;
