-- factory-ids-pgadmin.sql: run AFTER migration FactoryOnEveryRecord (M1).
-- One read-only SELECT, counts only: paste it into pgAdmin's Query Tool and press F5.
--
-- Every row of the result should say ok. "CHECK" means:
--   expected filled: some rows have no factory (created by old code after M1, or by raw SQL);
--   expected empty:  a row every factory shares was given to one factory.
-- audit_logs may have both: an entry without a factory is a platform or system action.
-- "assigned by M1" = tables where M1 gave rows without a link to the only factory with data.
WITH r (table_name, expected, factory_id) AS (
  SELECT 'tea_collection_records' AS table_name, 'filled' AS expected, factory_id FROM tea_collection_records
  UNION ALL
  SELECT 'settlements' AS table_name, 'filled' AS expected, factory_id FROM settlements
  UNION ALL
  SELECT 'estate_advances' AS table_name, 'filled' AS expected, factory_id FROM estate_advances
  UNION ALL
  SELECT 'fertilizer_requests' AS table_name, 'filled' AS expected, factory_id FROM fertilizer_requests
  UNION ALL
  SELECT 'fertilizer_deliveries' AS table_name, 'filled' AS expected, factory_id FROM fertilizer_deliveries
  UNION ALL
  SELECT 'fertilizer_charges' AS table_name, 'filled' AS expected, factory_id FROM fertilizer_charges
  UNION ALL
  SELECT 'fertilizer_payments' AS table_name, 'filled' AS expected, factory_id FROM fertilizer_payments
  UNION ALL
  SELECT 'stock_movements' AS table_name, 'filled' AS expected, factory_id FROM stock_movements
  UNION ALL
  SELECT 'fertilizer_batches' AS table_name, 'filled' AS expected, factory_id FROM fertilizer_batches
  UNION ALL
  SELECT 'employees' AS table_name, 'filled' AS expected, factory_id FROM employees
  UNION ALL
  SELECT 'salary_advances' AS table_name, 'filled' AS expected, factory_id FROM salary_advances
  UNION ALL
  SELECT 'employee_attendance' AS table_name, 'filled' AS expected, factory_id FROM employee_attendance
  UNION ALL
  SELECT 'payroll_runs' AS table_name, 'filled' AS expected, factory_id FROM payroll_runs
  UNION ALL
  SELECT 'pay_adjustments' AS table_name, 'filled' AS expected, factory_id FROM pay_adjustments
  UNION ALL
  SELECT 'expense_entries' AS table_name, 'filled' AS expected, factory_id FROM expense_entries
  UNION ALL
  SELECT 'complaints' AS table_name, 'filled' AS expected, factory_id FROM complaints
  UNION ALL
  SELECT 'grade_correction_requests' AS table_name, 'filled' AS expected, factory_id FROM grade_correction_requests
  UNION ALL
  SELECT 'agent_day_status' AS table_name, 'filled' AS expected, factory_id FROM agent_day_status
  UNION ALL
  SELECT 'holiday_requests' AS table_name, 'filled' AS expected, factory_id FROM holiday_requests
  UNION ALL
  SELECT 'estate_documents' AS table_name, 'filled' AS expected, factory_id FROM estate_documents
  UNION ALL
  SELECT 'pay_rates (employee rows)', 'filled', factory_id FROM pay_rates WHERE scope = 'employee'
  UNION ALL
  SELECT 'pay_rates (role rows)', 'empty', factory_id FROM pay_rates WHERE scope = 'role'
  UNION ALL
  SELECT 'holidays (closures)', 'filled', factory_id FROM holidays WHERE type = 'closure'
  UNION ALL
  SELECT 'holidays (Poya and public)', 'empty', factory_id FROM holidays WHERE type <> 'closure'
  UNION ALL
  SELECT 'audit_logs', 'either', factory_id FROM audit_logs
)
SELECT table_name, expected, count(*) AS total_rows,
       count(factory_id) AS with_factory,
       count(*) - count(factory_id) AS without_factory,
       CASE WHEN expected = 'filled' AND count(*) > count(factory_id) THEN 'CHECK'
            WHEN expected = 'empty' AND count(factory_id) > 0 THEN 'CHECK'
            ELSE 'ok' END AS result
  FROM r GROUP BY table_name, expected
UNION ALL
SELECT 'assigned by M1: ' || record, '-', (after ->> 'rows')::int, NULL, NULL, 'ok'
  FROM audit_logs WHERE action = 'Factory assigned by migration'
ORDER BY 1;
