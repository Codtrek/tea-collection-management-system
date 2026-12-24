-- pgAdmin version of portal-inbox.sql, for migration 1794400040000-PortalInbox.
-- Open it in pgAdmin's Query Tool on the Azure COPY and press Execute (F5); copy the result grid.
-- ONE read-only SELECT, one result table, counts only (no names, titles or bodies). Works in psql too.
-- Run it at four points: before the migration, after it, after the revert, after the second run.
-- The same query works at every point: columns added by the migration are read through to_jsonb(),
-- so a missing column reads as NULL instead of failing.
--
-- Columns: check | item | value | expected
SELECT r.check_name AS "check", r.item, r.value, r.expected
  FROM (
    -- the existing data: must not change at any point
    SELECT 1 AS ord, 'notifications by type' AS check_name, type::text AS item,
           count(*)::text AS value, 'the same at all four points' AS expected
      FROM notifications
     GROUP BY type
    UNION ALL
    SELECT 2, 'notifications by kind of recipient',
           CASE
             WHEN u.role IN ('factory_admin', 'factory_officer', 'factory_manager') THEN 'portal staff'
             WHEN u.role = 'collection_agent' THEN 'agent'
             WHEN u.role IN ('estate_owner', 'estate_manager') THEN 'estate owner / manager'
             ELSE 'other'
           END,
           count(*) || ' rows, ' || count(*) FILTER (WHERE n.is_read) || ' read',
           'the same at all four points'
      FROM notifications n
      LEFT JOIN users u ON u.id = n.user_id
     GROUP BY 3
    UNION ALL
    SELECT 3, 'grade_correction_requests', 'total / pending',
           count(*) || ' / ' || count(*) FILTER (WHERE status = 'pending'),
           'the same total at all four points'
      FROM grade_correction_requests
    UNION ALL
    -- the schema: present after a run, absent before and after the revert
    SELECT 4, 'inbox columns present', 'notifications.factory_id',
           (SELECT count(*) FROM information_schema.columns
             WHERE table_name = 'notifications' AND column_name = 'factory_id')::text,
           '0 before and after the revert; 1 after a run'
    UNION ALL
    SELECT 5, 'requester column present', 'grade_correction_requests.requested_by_user_id',
           (SELECT count(*) FROM information_schema.columns
             WHERE table_name = 'grade_correction_requests'
               AND column_name = 'requested_by_user_id')::text,
           '0 before and after the revert; 1 after a run'
    UNION ALL
    SELECT 6, 'inbox index present', 'idx_notifications_inbox',
           (SELECT count(*) FROM pg_indexes
             WHERE tablename = 'notifications' AND indexname = 'idx_notifications_inbox')::text,
           '0 before and after the revert; 1 after a run'
    UNION ALL
    SELECT 7, 'type CHECK lists the inbox types', 'grade_correction_decided and holiday_changed',
           (SELECT count(*) FROM pg_constraint
             WHERE conname = 'notifications_type_check'
               AND pg_get_constraintdef(oid) LIKE '%grade_correction_decided%'
               AND pg_get_constraintdef(oid) LIKE '%holiday_changed%')::text,
           '0 before and after the revert; 1 after a run'
    UNION ALL
    SELECT 8, 'type CHECK mentions holiday_changed', 'left behind by a revert?',
           (SELECT count(*) FROM pg_constraint
             WHERE conname = 'notifications_type_check'
               AND pg_get_constraintdef(oid) LIKE '%holiday_changed%')::text,
           '0 before and after the revert; 1 after a run'
    UNION ALL
    -- no backfill: every new column stays NULL on existing rows (all 0 at every point)
    SELECT 9, 'must be 0', 'notifications with factory_id set',
           count(*) FILTER (WHERE to_jsonb(n) ->> 'factory_id' IS NOT NULL)::text, '0'
      FROM notifications n
    UNION ALL
    SELECT 9, 'must be 0', 'notifications with read_at set',
           count(*) FILTER (WHERE to_jsonb(n) ->> 'read_at' IS NOT NULL)::text, '0'
      FROM notifications n
    UNION ALL
    SELECT 9, 'must be 0', 'notifications with reference_key set',
           count(*) FILTER (WHERE to_jsonb(n) ->> 'reference_key' IS NOT NULL)::text, '0'
      FROM notifications n
    UNION ALL
    SELECT 9, 'must be 0', 'notifications of an inbox type',
           count(*) FILTER (WHERE type IN ('advance_decided', 'advance_reschedule_decided',
                                           'estate_advance_reschedule_decided', 'pay_change_decided',
                                           'holiday_request_decided', 'holiday_changed',
                                           'payroll_processed', 'settlement_processed',
                                           'grade_correction_decided'))::text, '0'
      FROM notifications
    UNION ALL
    SELECT 9, 'must be 0', 'grade correction requests with a requester id',
           count(*) FILTER (WHERE to_jsonb(g) ->> 'requested_by_user_id' IS NOT NULL)::text, '0'
      FROM grade_correction_requests g
    UNION ALL
    SELECT 10, 'migration row', 'PortalInbox1794400040000',
           (SELECT count(*) FROM migrations WHERE name = 'PortalInbox1794400040000')::text,
           '0 before and after the revert; 1 after a run'
  ) r
 ORDER BY r.ord, r.item;
