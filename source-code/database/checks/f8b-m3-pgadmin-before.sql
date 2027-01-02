-- F8b-1, migration FactoryRequired1798821056743 (M3): run BEFORE it, in pgAdmin's Query Tool.
-- Read-only: one SELECT, counts and md5 fingerprints only (no names, NICs, phones or amounts).
-- Every row marked "(must be 0)" must be 0, or M3 stops with counts and changes nothing.
-- "active portal / agent accounts with no factory" must also be 0 before the PR can be merged:
-- the server now refuses such a caller on factory and agent routes.
-- Each "rows" and "md5" row must be equal in f8b-m3-pgadmin-before.sql and -after.sql: M3 only
-- makes factory_id required, so no row changes. The system_settings rows M3 moves must equal
-- m3_retired_settings after. Send the result as a CSV file by email (never on GitHub).
SELECT check_name, value FROM (
  SELECT   1 AS n, 'factories' AS check_name, (SELECT count(*) FROM factories)::text AS value
  UNION ALL
  SELECT   2 AS n, 'factories active' AS check_name, (SELECT count(*) FROM factories WHERE status = 'active')::text AS value
  UNION ALL
  SELECT   3 AS n, 'active portal accounts with no factory (must be 0)' AS check_name, ((SELECT count(*) FROM users u WHERE u.status = 'active' AND u.role IN ('factory_admin', 'factory_officer', 'factory_manager') AND NOT EXISTS (SELECT 1 FROM factory_employees fe WHERE fe.user_id = u.id)))::text AS value
  UNION ALL
  SELECT   4 AS n, 'active agent accounts with no factory (must be 0)' AS check_name, ((SELECT count(*) FROM users u WHERE u.status = 'active' AND u.role = 'collection_agent' AND NOT EXISTS (SELECT 1 FROM factory_employees fe WHERE fe.user_id = u.id)))::text AS value
  UNION ALL
  SELECT   5 AS n, 'agent_day_status: rows with no factory (must be 0)' AS check_name, (SELECT count(*) FROM agent_day_status WHERE factory_id IS NULL)::text AS value
  UNION ALL
  SELECT   6 AS n, 'complaints: rows with no factory (must be 0)' AS check_name, (SELECT count(*) FROM complaints WHERE factory_id IS NULL)::text AS value
  UNION ALL
  SELECT   7 AS n, 'employee_attendance: rows with no factory (must be 0)' AS check_name, (SELECT count(*) FROM employee_attendance WHERE factory_id IS NULL)::text AS value
  UNION ALL
  SELECT   8 AS n, 'employees: rows with no factory (must be 0)' AS check_name, (SELECT count(*) FROM employees WHERE factory_id IS NULL)::text AS value
  UNION ALL
  SELECT   9 AS n, 'estate_advances: rows with no factory (must be 0)' AS check_name, (SELECT count(*) FROM estate_advances WHERE factory_id IS NULL)::text AS value
  UNION ALL
  SELECT  10 AS n, 'expense_entries: rows with no factory (must be 0)' AS check_name, (SELECT count(*) FROM expense_entries WHERE factory_id IS NULL)::text AS value
  UNION ALL
  SELECT  11 AS n, 'fertilizer_batches: rows with no factory (must be 0)' AS check_name, (SELECT count(*) FROM fertilizer_batches WHERE factory_id IS NULL)::text AS value
  UNION ALL
  SELECT  12 AS n, 'fertilizer_charges: rows with no factory (must be 0)' AS check_name, (SELECT count(*) FROM fertilizer_charges WHERE factory_id IS NULL)::text AS value
  UNION ALL
  SELECT  13 AS n, 'fertilizer_deliveries: rows with no factory (must be 0)' AS check_name, (SELECT count(*) FROM fertilizer_deliveries WHERE factory_id IS NULL)::text AS value
  UNION ALL
  SELECT  14 AS n, 'fertilizer_payments: rows with no factory (must be 0)' AS check_name, (SELECT count(*) FROM fertilizer_payments WHERE factory_id IS NULL)::text AS value
  UNION ALL
  SELECT  15 AS n, 'fertilizer_requests: rows with no factory (must be 0)' AS check_name, (SELECT count(*) FROM fertilizer_requests WHERE factory_id IS NULL)::text AS value
  UNION ALL
  SELECT  16 AS n, 'grade_correction_requests: rows with no factory (must be 0)' AS check_name, (SELECT count(*) FROM grade_correction_requests WHERE factory_id IS NULL)::text AS value
  UNION ALL
  SELECT  17 AS n, 'holiday_requests: rows with no factory (must be 0)' AS check_name, (SELECT count(*) FROM holiday_requests WHERE factory_id IS NULL)::text AS value
  UNION ALL
  SELECT  18 AS n, 'pay_adjustments: rows with no factory (must be 0)' AS check_name, (SELECT count(*) FROM pay_adjustments WHERE factory_id IS NULL)::text AS value
  UNION ALL
  SELECT  19 AS n, 'pay_rates: rows with no factory (must be 0)' AS check_name, (SELECT count(*) FROM pay_rates WHERE factory_id IS NULL)::text AS value
  UNION ALL
  SELECT  20 AS n, 'payroll_runs: rows with no factory (must be 0)' AS check_name, (SELECT count(*) FROM payroll_runs WHERE factory_id IS NULL)::text AS value
  UNION ALL
  SELECT  21 AS n, 'salary_advances: rows with no factory (must be 0)' AS check_name, (SELECT count(*) FROM salary_advances WHERE factory_id IS NULL)::text AS value
  UNION ALL
  SELECT  22 AS n, 'settlements: rows with no factory (must be 0)' AS check_name, (SELECT count(*) FROM settlements WHERE factory_id IS NULL)::text AS value
  UNION ALL
  SELECT  23 AS n, 'stock_movements: rows with no factory (must be 0)' AS check_name, (SELECT count(*) FROM stock_movements WHERE factory_id IS NULL)::text AS value
  UNION ALL
  SELECT  24 AS n, 'tea_collection_records: rows with no factory (must be 0)' AS check_name, (SELECT count(*) FROM tea_collection_records WHERE factory_id IS NULL)::text AS value
  UNION ALL
  SELECT  25 AS n, 'tea_collection_requests: rows with no factory (must be 0)' AS check_name, (SELECT count(*) FROM tea_collection_requests WHERE factory_id IS NULL)::text AS value
  UNION ALL
  SELECT  26 AS n, 'holidays: closure rows with no factory (must be 0)' AS check_name, (SELECT count(*) FROM holidays WHERE NOT (factory_id IS NOT NULL OR type IN ('public', 'poya') OR source = 'google'))::text AS value
  UNION ALL
  SELECT  27 AS n, 'settlements: estates settled at two factories in one month (expected 0)' AS check_name, (SELECT count(*) FROM (SELECT 1 FROM settlements WHERE status <> 'legacy' GROUP BY estate_id, period HAVING count(*) > 1) d)::text AS value
  UNION ALL
  SELECT  28 AS n, 'm2 tables present (same as before: M3 keeps them)' AS check_name, (SELECT (to_regclass('public.m2_setting_copies') IS NOT NULL)::int + (to_regclass('public.m2_removed_defaults') IS NOT NULL)::int)::text AS value
  UNION ALL
  SELECT  29 AS n, 'system_settings: rows' AS check_name, (SELECT count(*) FROM system_settings)::text AS value
  UNION ALL
  SELECT  30 AS n, 'system_settings: rows kept (security)' AS check_name, (SELECT count(*) FROM system_settings WHERE key = 'security')::text AS value
  UNION ALL
  SELECT  31 AS n, 'system_settings: rows M3 moves to m3_retired_settings' AS check_name, (SELECT count(*) FROM system_settings WHERE key <> 'security')::text AS value
  UNION ALL
  SELECT  32 AS n, 'system_settings: md5 of the security row' AS check_name, (SELECT md5(coalesce(string_agg(ROW(key, value, updated_by, updated_at)::text, '|' ORDER BY key), '')) FROM system_settings WHERE key = 'security')::text AS value
  UNION ALL
  SELECT  33 AS n, 'system_settings: md5 of the rows M3 moves' AS check_name, (SELECT md5(coalesce(string_agg(ROW(key, value, updated_by, updated_at)::text, '|' ORDER BY key), '')) FROM system_settings WHERE key <> 'security')::text AS value
  UNION ALL
  SELECT  34 AS n, 'agent_day_status: rows' AS check_name, (SELECT count(*) FROM agent_day_status)::text AS value
  UNION ALL
  SELECT  35 AS n, 'agent_day_status: md5' AS check_name, (SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM agent_day_status x)::text AS value
  UNION ALL
  SELECT  36 AS n, 'complaints: rows' AS check_name, (SELECT count(*) FROM complaints)::text AS value
  UNION ALL
  SELECT  37 AS n, 'complaints: md5' AS check_name, (SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM complaints x)::text AS value
  UNION ALL
  SELECT  38 AS n, 'employee_attendance: rows' AS check_name, (SELECT count(*) FROM employee_attendance)::text AS value
  UNION ALL
  SELECT  39 AS n, 'employee_attendance: md5' AS check_name, (SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM employee_attendance x)::text AS value
  UNION ALL
  SELECT  40 AS n, 'employees: rows' AS check_name, (SELECT count(*) FROM employees)::text AS value
  UNION ALL
  SELECT  41 AS n, 'employees: md5' AS check_name, (SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM employees x)::text AS value
  UNION ALL
  SELECT  42 AS n, 'estate_advances: rows' AS check_name, (SELECT count(*) FROM estate_advances)::text AS value
  UNION ALL
  SELECT  43 AS n, 'estate_advances: md5' AS check_name, (SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM estate_advances x)::text AS value
  UNION ALL
  SELECT  44 AS n, 'expense_entries: rows' AS check_name, (SELECT count(*) FROM expense_entries)::text AS value
  UNION ALL
  SELECT  45 AS n, 'expense_entries: md5' AS check_name, (SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM expense_entries x)::text AS value
  UNION ALL
  SELECT  46 AS n, 'fertilizer_batches: rows' AS check_name, (SELECT count(*) FROM fertilizer_batches)::text AS value
  UNION ALL
  SELECT  47 AS n, 'fertilizer_batches: md5' AS check_name, (SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM fertilizer_batches x)::text AS value
  UNION ALL
  SELECT  48 AS n, 'fertilizer_charges: rows' AS check_name, (SELECT count(*) FROM fertilizer_charges)::text AS value
  UNION ALL
  SELECT  49 AS n, 'fertilizer_charges: md5' AS check_name, (SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM fertilizer_charges x)::text AS value
  UNION ALL
  SELECT  50 AS n, 'fertilizer_deliveries: rows' AS check_name, (SELECT count(*) FROM fertilizer_deliveries)::text AS value
  UNION ALL
  SELECT  51 AS n, 'fertilizer_deliveries: md5' AS check_name, (SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM fertilizer_deliveries x)::text AS value
  UNION ALL
  SELECT  52 AS n, 'fertilizer_payments: rows' AS check_name, (SELECT count(*) FROM fertilizer_payments)::text AS value
  UNION ALL
  SELECT  53 AS n, 'fertilizer_payments: md5' AS check_name, (SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM fertilizer_payments x)::text AS value
  UNION ALL
  SELECT  54 AS n, 'fertilizer_requests: rows' AS check_name, (SELECT count(*) FROM fertilizer_requests)::text AS value
  UNION ALL
  SELECT  55 AS n, 'fertilizer_requests: md5' AS check_name, (SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM fertilizer_requests x)::text AS value
  UNION ALL
  SELECT  56 AS n, 'grade_correction_requests: rows' AS check_name, (SELECT count(*) FROM grade_correction_requests)::text AS value
  UNION ALL
  SELECT  57 AS n, 'grade_correction_requests: md5' AS check_name, (SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM grade_correction_requests x)::text AS value
  UNION ALL
  SELECT  58 AS n, 'holiday_requests: rows' AS check_name, (SELECT count(*) FROM holiday_requests)::text AS value
  UNION ALL
  SELECT  59 AS n, 'holiday_requests: md5' AS check_name, (SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM holiday_requests x)::text AS value
  UNION ALL
  SELECT  60 AS n, 'pay_adjustments: rows' AS check_name, (SELECT count(*) FROM pay_adjustments)::text AS value
  UNION ALL
  SELECT  61 AS n, 'pay_adjustments: md5' AS check_name, (SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM pay_adjustments x)::text AS value
  UNION ALL
  SELECT  62 AS n, 'pay_rates: rows' AS check_name, (SELECT count(*) FROM pay_rates)::text AS value
  UNION ALL
  SELECT  63 AS n, 'pay_rates: md5' AS check_name, (SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM pay_rates x)::text AS value
  UNION ALL
  SELECT  64 AS n, 'payroll_runs: rows' AS check_name, (SELECT count(*) FROM payroll_runs)::text AS value
  UNION ALL
  SELECT  65 AS n, 'payroll_runs: md5' AS check_name, (SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM payroll_runs x)::text AS value
  UNION ALL
  SELECT  66 AS n, 'salary_advances: rows' AS check_name, (SELECT count(*) FROM salary_advances)::text AS value
  UNION ALL
  SELECT  67 AS n, 'salary_advances: md5' AS check_name, (SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM salary_advances x)::text AS value
  UNION ALL
  SELECT  68 AS n, 'settlements: rows' AS check_name, (SELECT count(*) FROM settlements)::text AS value
  UNION ALL
  SELECT  69 AS n, 'settlements: md5' AS check_name, (SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM settlements x)::text AS value
  UNION ALL
  SELECT  70 AS n, 'stock_movements: rows' AS check_name, (SELECT count(*) FROM stock_movements)::text AS value
  UNION ALL
  SELECT  71 AS n, 'stock_movements: md5' AS check_name, (SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM stock_movements x)::text AS value
  UNION ALL
  SELECT  72 AS n, 'tea_collection_records: rows' AS check_name, (SELECT count(*) FROM tea_collection_records)::text AS value
  UNION ALL
  SELECT  73 AS n, 'tea_collection_records: md5' AS check_name, (SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM tea_collection_records x)::text AS value
  UNION ALL
  SELECT  74 AS n, 'tea_collection_requests: rows' AS check_name, (SELECT count(*) FROM tea_collection_requests)::text AS value
  UNION ALL
  SELECT  75 AS n, 'tea_collection_requests: md5' AS check_name, (SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM tea_collection_requests x)::text AS value
  UNION ALL
  SELECT  76 AS n, 'holidays: rows' AS check_name, (SELECT count(*) FROM holidays)::text AS value
  UNION ALL
  SELECT  77 AS n, 'holidays: md5' AS check_name, (SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM holidays x)::text AS value
) c ORDER BY n;
