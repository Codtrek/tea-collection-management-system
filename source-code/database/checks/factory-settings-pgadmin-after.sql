-- F8a, migration FactorySettings1798523973230: run AFTER it, in pgAdmin's Query Tool.
-- Read-only: one SELECT, counts and md5 fingerprints only (no names, no prices).
-- Every "md5 …" row must be equal in factory-settings-pgadmin-before.sql and -after.sql: the
-- md5 text is the same in both files (and in the migration); only the WHERE differs, because
-- before the migration the setting tables have no factory_id and every row is the home
-- factory's. "home factory rows" after = "rows" before. Expected after: 0 rows without a
-- factory, 0 links to another factory's row, 0 factories without a profile or a matrix.
-- Needs the migration to have run (it reads m2_setting_copies).
WITH home AS (
  -- the home factory the migration chose (it keeps every original row and id)
  SELECT factory_id AS id FROM m2_setting_copies WHERE table_name = ''
)
SELECT check_name, value FROM (
  SELECT   1 AS n, 'factories' AS check_name, (SELECT count(*) FROM factories)::text AS value
  UNION ALL
  SELECT   2 AS n, 'factories active' AS check_name, (SELECT count(*) FROM factories WHERE status = 'active')::text AS value
  UNION ALL
  SELECT   3 AS n, 'home factory id' AS check_name, (SELECT id FROM home)::text AS value
  UNION ALL
  SELECT   4 AS n, 'grade_rates: rows' AS check_name, (SELECT count(*) FROM grade_rates WHERE true)::text AS value
  UNION ALL
  SELECT   5 AS n, 'grade_rates: home factory rows' AS check_name, (SELECT count(*) FROM grade_rates WHERE factory_id = (SELECT id FROM home))::text AS value
  UNION ALL
  SELECT   6 AS n, 'grade_rates: home factory live rows' AS check_name, (SELECT count(*) FROM grade_rates WHERE factory_id = (SELECT id FROM home) AND cancelled_at IS NULL)::text AS value
  UNION ALL
  SELECT   7 AS n, 'grade_rates: md5 of the home factory rows' AS check_name, (SELECT md5(coalesce(string_agg(ROW(id, super_rate, normal_rate, effective_date, set_by, created_at, reason, cancelled_at, cancelled_by, cancel_reason)::text, '|' ORDER BY id), '')) FROM grade_rates WHERE factory_id = (SELECT id FROM home))::text AS value
  UNION ALL
  SELECT   8 AS n, 'transport_rates: rows' AS check_name, (SELECT count(*) FROM transport_rates WHERE true)::text AS value
  UNION ALL
  SELECT   9 AS n, 'transport_rates: home factory rows' AS check_name, (SELECT count(*) FROM transport_rates WHERE factory_id = (SELECT id FROM home))::text AS value
  UNION ALL
  SELECT  10 AS n, 'transport_rates: home factory live rows' AS check_name, (SELECT count(*) FROM transport_rates WHERE factory_id = (SELECT id FROM home) AND cancelled_at IS NULL)::text AS value
  UNION ALL
  SELECT  11 AS n, 'transport_rates: md5 of the home factory rows' AS check_name, (SELECT md5(coalesce(string_agg(ROW(id, effective_date, basis, rate, minimum_charge, basis_confirmed, never_applied, reason, set_by, created_at, cancelled_at, cancelled_by, cancel_reason)::text, '|' ORDER BY id), '')) FROM transport_rates WHERE factory_id = (SELECT id FROM home))::text AS value
  UNION ALL
  SELECT  12 AS n, 'fertilizer_item_prices: rows' AS check_name, (SELECT count(*) FROM fertilizer_item_prices WHERE true)::text AS value
  UNION ALL
  SELECT  13 AS n, 'fertilizer_item_prices: home factory rows' AS check_name, (SELECT count(*) FROM fertilizer_item_prices WHERE factory_id = (SELECT id FROM home))::text AS value
  UNION ALL
  SELECT  14 AS n, 'fertilizer_item_prices: home factory live rows' AS check_name, (SELECT count(*) FROM fertilizer_item_prices WHERE factory_id = (SELECT id FROM home) AND cancelled_at IS NULL)::text AS value
  UNION ALL
  SELECT  15 AS n, 'fertilizer_item_prices: md5 of the home factory rows' AS check_name, (SELECT md5(coalesce(string_agg(ROW(id, item, rate_per_kg, effective_date, set_by, created_at, unit, bag_size_kg, price_per_unit, reason, cancelled_at, cancelled_by, cancel_reason)::text, '|' ORDER BY id), '')) FROM fertilizer_item_prices WHERE factory_id = (SELECT id FROM home))::text AS value
  UNION ALL
  SELECT  16 AS n, 'pay_rates: rows' AS check_name, (SELECT count(*) FROM pay_rates WHERE scope = 'role')::text AS value
  UNION ALL
  SELECT  17 AS n, 'pay_rates: home factory rows' AS check_name, (SELECT count(*) FROM pay_rates WHERE scope = 'role' AND factory_id = (SELECT id FROM home))::text AS value
  UNION ALL
  SELECT  18 AS n, 'pay_rates: md5 of the home factory rows' AS check_name, (SELECT md5(coalesce(string_agg(ROW(id, scope, role, employee_id, effective_date, day_rate, day_ot_rate, night_rate, night_ot_rate, reason, set_by, source, adjustment_id, created_at)::text, '|' ORDER BY id), '')) FROM pay_rates WHERE scope = 'role' AND factory_id = (SELECT id FROM home))::text AS value
  UNION ALL
  SELECT  19 AS n, 'expense_categories: rows' AS check_name, (SELECT count(*) FROM expense_categories WHERE true)::text AS value
  UNION ALL
  SELECT  20 AS n, 'expense_categories: home factory rows' AS check_name, (SELECT count(*) FROM expense_categories WHERE factory_id = (SELECT id FROM home))::text AS value
  UNION ALL
  SELECT  21 AS n, 'expense_categories: md5 of the home factory rows' AS check_name, (SELECT md5(coalesce(string_agg(ROW(id, name, active, sort_order, updated_by, updated_at, created_at)::text, '|' ORDER BY id), '')) FROM expense_categories WHERE factory_id = (SELECT id FROM home))::text AS value
  UNION ALL
  SELECT  22 AS n, 'weekly_holiday_rules: rows' AS check_name, (SELECT count(*) FROM weekly_holiday_rules WHERE true)::text AS value
  UNION ALL
  SELECT  23 AS n, 'weekly_holiday_rules: home factory rows' AS check_name, (SELECT count(*) FROM weekly_holiday_rules WHERE factory_id = (SELECT id FROM home))::text AS value
  UNION ALL
  SELECT  24 AS n, 'weekly_holiday_rules: md5 of the home factory rows' AS check_name, (SELECT md5(coalesce(string_agg(ROW(id, category, weekdays, half_day_weekday, effective_from, created_by, created_at)::text, '|' ORDER BY id), '')) FROM weekly_holiday_rules WHERE factory_id = (SELECT id FROM home))::text AS value
  UNION ALL
  SELECT  25 AS n, 'holiday_types: rows' AS check_name, (SELECT count(*) FROM holiday_types WHERE true)::text AS value
  UNION ALL
  SELECT  26 AS n, 'holiday_types: home factory rows' AS check_name, (SELECT count(*) FROM holiday_types WHERE factory_id = (SELECT id FROM home))::text AS value
  UNION ALL
  SELECT  27 AS n, 'holiday_types: md5 of the home factory rows' AS check_name, (SELECT md5(coalesce(string_agg(ROW(type, label, paid, work_allowed, updated_by, updated_at)::text, '|' ORDER BY type), '')) FROM holiday_types WHERE factory_id = (SELECT id FROM home))::text AS value
  UNION ALL
  SELECT  28 AS n, 'role_permissions: rows' AS check_name, (SELECT count(*) FROM role_permissions WHERE true)::text AS value
  UNION ALL
  SELECT  29 AS n, 'role_permissions: home factory rows' AS check_name, (SELECT count(*) FROM role_permissions WHERE factory_id = (SELECT id FROM home))::text AS value
  UNION ALL
  SELECT  30 AS n, 'role_permissions: md5 of the home factory rows' AS check_name, (SELECT md5(coalesce(string_agg(ROW(role, module, level)::text, '|' ORDER BY role, module), '')) FROM role_permissions WHERE factory_id = (SELECT id FROM home))::text AS value
  UNION ALL
  SELECT  31 AS n, 'settlements with a transport rate' AS check_name, (SELECT count(*) FROM settlements WHERE transport_version_id IS NOT NULL)::text AS value
  UNION ALL
  SELECT  32 AS n, 'fertilizer requests with a price' AS check_name, (SELECT count(*) FROM fertilizer_requests WHERE price_id IS NOT NULL)::text AS value
  UNION ALL
  SELECT  33 AS n, 'fertilizer requests whose price is missing' AS check_name, (SELECT count(*) FROM fertilizer_requests f WHERE f.price_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fertilizer_item_prices p WHERE p.id = f.price_id))::text AS value
  UNION ALL
  SELECT  34 AS n, 'expense entries with a category' AS check_name, (SELECT count(*) FROM expense_entries WHERE category_id IS NOT NULL)::text AS value
  UNION ALL
  SELECT  35 AS n, 'md5: settlements → transport rate' AS check_name, (SELECT md5(coalesce(string_agg(ROW(s.id, s.transport_version_id, r.effective_date, r.basis, r.rate, r.minimum_charge)::text, '|' ORDER BY s.id), '')) FROM settlements s LEFT JOIN transport_rates r ON r.id = s.transport_version_id WHERE s.transport_version_id IS NOT NULL AND (s.factory_id IS NULL OR s.factory_id = (SELECT id FROM home)))::text AS value
  UNION ALL
  SELECT  36 AS n, 'md5: fertilizer requests → price' AS check_name, (SELECT md5(coalesce(string_agg(ROW(f.id, f.price_id, p.item, p.effective_date, p.rate_per_kg, p.price_per_unit)::text, '|' ORDER BY f.id), '')) FROM fertilizer_requests f LEFT JOIN fertilizer_item_prices p ON p.id = f.price_id WHERE f.price_id IS NOT NULL AND (f.factory_id IS NULL OR f.factory_id = (SELECT id FROM home)))::text AS value
  UNION ALL
  SELECT  37 AS n, 'md5: expense entries → category' AS check_name, (SELECT md5(coalesce(string_agg(ROW(e.id, e.category_id, c.name)::text, '|' ORDER BY e.id), '')) FROM expense_entries e LEFT JOIN expense_categories c ON c.id = e.category_id WHERE e.category_id IS NOT NULL AND (e.factory_id IS NULL OR e.factory_id = (SELECT id FROM home)))::text AS value
  UNION ALL
  SELECT  38 AS n, 'md5: settlement amounts (all)' AS check_name, (SELECT md5(coalesce(string_agg(ROW(id, super_kg, normal_kg, super_rate, normal_rate, gross_amount, adjustment_amount, transport_cost, transport_charge, transport_carried_in, transport_carried_out, fertilizer_deduction, advance_deduction)::text, '|' ORDER BY id), '')) FROM settlements)::text AS value
  UNION ALL
  SELECT  39 AS n, 'md5: payroll amounts (all)' AS check_name, (SELECT md5(coalesce(string_agg(ROW(id, day_hours, day_ot_hours, night_hours, night_ot_hours, day_rate, day_ot_rate, night_rate, night_ot_rate, gross, deductions_advances, deductions_other)::text, '|' ORDER BY id), '')) FROM payroll_runs)::text AS value
  UNION ALL
  SELECT  40 AS n, 'md5: system_settings (unchanged)' AS check_name, (SELECT md5(coalesce(string_agg(ROW(key, value, updated_by, updated_at)::text, '|' ORDER BY key), '')) FROM system_settings)::text AS value
  UNION ALL
  SELECT  41 AS n, 'grade_rates: rows of the other factories' AS check_name, (SELECT count(*) FROM grade_rates WHERE factory_id <> (SELECT id FROM home))::text AS value
  UNION ALL
  SELECT  42 AS n, 'grade_rates: rows without a factory' AS check_name, (SELECT count(*) FROM grade_rates WHERE factory_id IS NULL)::text AS value
  UNION ALL
  SELECT  43 AS n, 'transport_rates: rows of the other factories' AS check_name, (SELECT count(*) FROM transport_rates WHERE factory_id <> (SELECT id FROM home))::text AS value
  UNION ALL
  SELECT  44 AS n, 'transport_rates: rows without a factory' AS check_name, (SELECT count(*) FROM transport_rates WHERE factory_id IS NULL)::text AS value
  UNION ALL
  SELECT  45 AS n, 'fertilizer_item_prices: rows of the other factories' AS check_name, (SELECT count(*) FROM fertilizer_item_prices WHERE factory_id <> (SELECT id FROM home))::text AS value
  UNION ALL
  SELECT  46 AS n, 'fertilizer_item_prices: rows without a factory' AS check_name, (SELECT count(*) FROM fertilizer_item_prices WHERE factory_id IS NULL)::text AS value
  UNION ALL
  SELECT  47 AS n, 'pay_rates: rows of the other factories' AS check_name, (SELECT count(*) FROM pay_rates WHERE scope = 'role' AND factory_id <> (SELECT id FROM home))::text AS value
  UNION ALL
  SELECT  48 AS n, 'pay_rates: rows without a factory' AS check_name, (SELECT count(*) FROM pay_rates WHERE scope = 'role' AND factory_id IS NULL)::text AS value
  UNION ALL
  SELECT  49 AS n, 'expense_categories: rows of the other factories' AS check_name, (SELECT count(*) FROM expense_categories WHERE factory_id <> (SELECT id FROM home))::text AS value
  UNION ALL
  SELECT  50 AS n, 'expense_categories: rows without a factory' AS check_name, (SELECT count(*) FROM expense_categories WHERE factory_id IS NULL)::text AS value
  UNION ALL
  SELECT  51 AS n, 'weekly_holiday_rules: rows of the other factories' AS check_name, (SELECT count(*) FROM weekly_holiday_rules WHERE factory_id <> (SELECT id FROM home))::text AS value
  UNION ALL
  SELECT  52 AS n, 'weekly_holiday_rules: rows without a factory' AS check_name, (SELECT count(*) FROM weekly_holiday_rules WHERE factory_id IS NULL)::text AS value
  UNION ALL
  SELECT  53 AS n, 'holiday_types: rows of the other factories' AS check_name, (SELECT count(*) FROM holiday_types WHERE factory_id <> (SELECT id FROM home))::text AS value
  UNION ALL
  SELECT  54 AS n, 'holiday_types: rows without a factory' AS check_name, (SELECT count(*) FROM holiday_types WHERE factory_id IS NULL)::text AS value
  UNION ALL
  SELECT  55 AS n, 'role_permissions: rows of the other factories' AS check_name, (SELECT count(*) FROM role_permissions WHERE factory_id <> (SELECT id FROM home))::text AS value
  UNION ALL
  SELECT  56 AS n, 'role_permissions: rows without a factory' AS check_name, (SELECT count(*) FROM role_permissions WHERE factory_id IS NULL)::text AS value
  UNION ALL
  SELECT  57 AS n, 'settlements pointing at another factory’s transport rate' AS check_name, (SELECT count(*) FROM settlements s JOIN transport_rates r ON r.id = s.transport_version_id WHERE s.factory_id IS DISTINCT FROM r.factory_id)::text AS value
  UNION ALL
  SELECT  58 AS n, 'fertilizer requests pointing at another factory’s price' AS check_name, (SELECT count(*) FROM fertilizer_requests f JOIN fertilizer_item_prices p ON p.id = f.price_id WHERE f.factory_id IS DISTINCT FROM p.factory_id)::text AS value
  UNION ALL
  SELECT  59 AS n, 'expense entries pointing at another factory’s category' AS check_name, (SELECT count(*) FROM expense_entries e JOIN expense_categories c ON c.id = e.category_id WHERE e.factory_id IS DISTINCT FROM c.factory_id)::text AS value
  UNION ALL
  SELECT  60 AS n, 'factory_settings: rows' AS check_name, (SELECT count(*) FROM factory_settings)::text AS value
  UNION ALL
  SELECT  61 AS n, 'factories without their own profile' AS check_name, (SELECT count(*) FROM factories f WHERE NOT EXISTS (SELECT 1 FROM factory_settings s WHERE s.factory_id = f.id AND s.key = 'factoryProfile'))::text AS value
  UNION ALL
  SELECT  62 AS n, 'factories without a permission matrix' AS check_name, (SELECT count(*) FROM factories f WHERE NOT EXISTS (SELECT 1 FROM role_permissions p WHERE p.factory_id = f.id))::text AS value
) c
ORDER BY n;
