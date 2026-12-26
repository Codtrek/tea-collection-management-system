-- bank-files-after-pgadmin.sql: run AFTER migration BankPaymentFiles.
-- One read-only SELECT, counts only: paste it into pgAdmin's Query Tool and press F5.
-- It names no person and shows no amounts or account numbers.
--
-- Every "result" should say ok right after the migration. Once people use bank payment files,
-- the "rows in" lines are no longer 0; the others must still say ok.
-- The "must stay the same" rows are for comparing with the grid taken before the migration
-- (the migration adds 8 permissions, so they aren't in that list).
WITH t (sort_no, what, found, expected) AS (
  SELECT 1, 'bank file migration is there',
         (SELECT count(*) FROM migrations WHERE name = 'BankPaymentFiles1798278883513'), 1::bigint
  UNION ALL
  SELECT 2, 'bank file tables',
         (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'
            AND table_name IN ('bank_payment_files', 'bank_payment_file_lines', 'bank_payment_left_out', 'bank_file_settings')), 4
  UNION ALL
  SELECT 3, 'one payment, one file: working unique indexes',
         (SELECT count(*) FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
           WHERE i.indisunique AND i.indisvalid AND i.indpred IS NOT NULL
             AND c.relname IN ('bank_payment_file_lines_settlement_live_key', 'bank_payment_file_lines_payroll_live_key',
                               'bank_payment_left_out_settlement_open_key', 'bank_payment_left_out_payroll_open_key')), 4
  UNION ALL
  SELECT 4, 'line follows its file''s status (foreign key)',
         (SELECT count(*) FROM pg_constraint WHERE conname = 'bank_payment_file_lines_file_fkey'
             AND contype = 'f' AND confupdtype = 'c' AND convalidated), 1
  UNION ALL
  SELECT 5, 'two people to cancel (check)',
         (SELECT count(*) FROM pg_constraint WHERE conname = 'bank_payment_files_two_people_check'
             AND contype = 'c' AND convalidated), 1
  UNION ALL
  SELECT 6, 'factory is required on every bank file table',
         (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'factory_id'
             AND is_nullable = 'NO'
             AND table_name IN ('bank_payment_files', 'bank_payment_file_lines', 'bank_payment_left_out', 'bank_file_settings')), 4
  UNION ALL
  SELECT 7, 'bank file permissions, at the planned levels',
         (SELECT count(*) FROM role_permissions
           WHERE (role, module, level) IN (
             ('Administrator', 'bankFiles', 'approve'), ('Manager', 'bankFiles', 'view'),
             ('Officer', 'bankFiles', 'none'), ('ReceivingOfficer', 'bankFiles', 'none'),
             ('Administrator', 'bankFilesCancel', 'view'), ('Manager', 'bankFilesCancel', 'approve'),
             ('Officer', 'bankFilesCancel', 'none'), ('ReceivingOfficer', 'bankFilesCancel', 'none'))), 8
  UNION ALL
  SELECT 8, 'bank file inbox types allowed',
         (SELECT count(*) FROM pg_constraint WHERE conname = 'notifications_type_check' AND convalidated
             AND pg_get_constraintdef(oid) LIKE '%bank_file_cancel_requested%'
             AND pg_get_constraintdef(oid) LIKE '%bank_file_cancel_decided%'), 1
  UNION ALL SELECT 9, 'rows in bank_payment_files', (SELECT count(*) FROM bank_payment_files), 0
  UNION ALL SELECT 10, 'rows in bank_file_settings (no start month yet)', (SELECT count(*) FROM bank_file_settings), 0
  UNION ALL SELECT 11, 'must stay the same: settlements', (SELECT count(*) FROM settlements), NULL
  UNION ALL SELECT 12, 'must stay the same: payroll rows', (SELECT count(*) FROM payroll_runs), NULL
  UNION ALL SELECT 14, 'must stay the same: notifications', (SELECT count(*) FROM notifications), NULL
  UNION ALL SELECT 15, 'must stay the same: audit entries', (SELECT count(*) FROM audit_logs), NULL
)
SELECT what, found, expected,
       CASE WHEN expected IS NULL THEN '-' WHEN found = expected THEN 'ok' ELSE 'CHECK' END AS result
  FROM t ORDER BY sort_no;
