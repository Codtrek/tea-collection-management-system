-- bank-files-before-pgadmin.sql: run BEFORE migration BankPaymentFiles.
-- One read-only SELECT, counts only: paste it into pgAdmin's Query Tool and press F5.
-- It names no person and shows no amounts or account numbers.
--
-- Every "result" should say ok. "CHECK" means the database isn't ready for the migration.
-- The last rows ("must stay the same") are for comparing with the grid taken after the undo.
WITH t (sort_no, what, found, expected) AS (
  SELECT 1, 'F1 migration (FactoryOnEveryRecord) is there',
         (SELECT count(*) FROM migrations WHERE name = 'FactoryOnEveryRecord1798276200570'), 1::bigint
  UNION ALL
  SELECT 2, 'bank file migration is there',
         (SELECT count(*) FROM migrations WHERE name = 'BankPaymentFiles1798278883513'), 0
  UNION ALL
  SELECT 3, 'bank file tables',
         (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'
            AND table_name IN ('bank_payment_files', 'bank_payment_file_lines', 'bank_payment_left_out', 'bank_file_settings')), 0
  UNION ALL
  SELECT 4, 'bank file permissions',
         (SELECT count(*) FROM role_permissions WHERE module IN ('bankFiles', 'bankFilesCancel')), 0
  UNION ALL
  SELECT 5, 'bank file inbox types allowed',
         (SELECT count(*) FROM pg_constraint WHERE conname = 'notifications_type_check'
            AND pg_get_constraintdef(oid) LIKE '%bank_file_cancel%'), 0
  UNION ALL
  SELECT 6, 'settlements without a factory',
         (SELECT count(*) FROM settlements WHERE factory_id IS NULL), 0
  UNION ALL
  SELECT 7, 'payroll rows without a factory',
         (SELECT count(*) FROM payroll_runs WHERE factory_id IS NULL), 0
  UNION ALL SELECT 11, 'must stay the same: settlements', (SELECT count(*) FROM settlements), NULL
  UNION ALL SELECT 12, 'must stay the same: payroll rows', (SELECT count(*) FROM payroll_runs), NULL
  UNION ALL SELECT 13, 'must stay the same: permissions', (SELECT count(*) FROM role_permissions), NULL
  UNION ALL SELECT 14, 'must stay the same: notifications', (SELECT count(*) FROM notifications), NULL
  UNION ALL SELECT 15, 'must stay the same: audit entries', (SELECT count(*) FROM audit_logs), NULL
)
SELECT what, found, expected,
       CASE WHEN expected IS NULL THEN '-' WHEN found = expected THEN 'ok' ELSE 'CHECK' END AS result
  FROM t ORDER BY sort_no;
