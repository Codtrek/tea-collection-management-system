-- factory-trace-pgadmin.sql: run BEFORE migration FactoryOnEveryRecord (M1).
-- One read-only SELECT, counts only: paste it into pgAdmin's Query Tool and press F5.
-- It names no person and shows no amounts.
--
-- For each table that gets a factory_id:
--   total_rows      rows in the table
--   traced          rows whose links all name one factory
--   cannot_trace    rows with no link to a factory (M1 gives them to the only factory with data)
--   links_disagree  rows whose links name two or more factories (M1 stops)
-- Last two rows:
--   factories             total_rows = all, traced = active
--   factories with data   total_rows = factories that any row in any table points at
--
-- M1 runs only if links_disagree is 0 everywhere and, when any row can't be traced,
-- "factories with data" is exactly 1. audit_logs may keep rows without a factory.
--
-- Links used, never a guess:
--   route, agent, staff login, the parent row (request, delivery, record, employee), and the
--   estate's factory when only one factory ever had it. A batch: its stock movements.
-- Shared holidays (Poya, public) and role pay rates are not counted.
WITH
refs AS (
  SELECT DISTINCT cl.relname::text AS tbl, a.attname::text AS col
    FROM pg_constraint co
    JOIN pg_class cl ON cl.oid = co.conrelid
    JOIN pg_namespace ns ON ns.oid = cl.relnamespace AND ns.nspname = 'public'
    JOIN unnest(co.conkey) WITH ORDINALITY k(attnum, ord) ON true
    JOIN unnest(co.confkey) WITH ORDINALITY fk(attnum, ord) ON fk.ord = k.ord
    JOIN pg_attribute a ON a.attrelid = co.conrelid AND a.attnum = k.attnum
    JOIN pg_attribute fa ON fa.attrelid = co.confrelid AND fa.attnum = fk.attnum
   WHERE co.contype = 'f' AND co.confrelid = 'public.factories'::regclass AND fa.attname = 'id'
  UNION
  SELECT c.table_name::text, c.column_name::text
    FROM information_schema.columns c
    JOIN information_schema.tables tb
      ON tb.table_schema = c.table_schema AND tb.table_name = c.table_name
     AND tb.table_type = 'BASE TABLE'
   WHERE c.table_schema = 'public' AND c.column_name = 'factory_id'
),
est_f AS (
  SELECT estate_id, min(factory_id) AS factory_id
  FROM estate_factory_memberships
  WHERE status IN ('approved', 'suspended', 'left')
  GROUP BY estate_id
  HAVING count(DISTINCT factory_id) = 1
),
user_f AS (SELECT user_id, factory_id FROM factory_employees),
agent_f AS (SELECT id AS agent_id, employee_id, factory_id FROM collection_agents),
route_f AS (SELECT id AS route_id, factory_id FROM routes),
rec AS (
  SELECT r.id, ARRAY(SELECT DISTINCT x FROM unnest(ARRAY[
      (SELECT factory_id FROM route_f WHERE route_id = r.route_id),
      (SELECT factory_id FROM agent_f WHERE agent_id = r.agent_id),
      (SELECT factory_id FROM est_f WHERE estate_id = r.estate_id)
    ]) x WHERE x IS NOT NULL) AS fs
  FROM tea_collection_records r
),
req AS (
  SELECT q.id, ARRAY(SELECT DISTINCT x FROM unnest(ARRAY[
      q.factory_id,
      (SELECT factory_id FROM route_f WHERE route_id = q.route_id),
      (SELECT factory_id FROM est_f WHERE estate_id = q.estate_id)
    ]) x WHERE x IS NOT NULL) AS fs
  FROM fertilizer_requests q
),
emp AS (
  SELECT e.id, ARRAY(SELECT DISTINCT x FROM unnest(ARRAY[
      (SELECT factory_id FROM user_f WHERE user_id = e.user_id),
      (SELECT min(factory_id) FROM collection_agents WHERE hr_employee_id = e.id),
      (SELECT max(factory_id) FROM collection_agents WHERE hr_employee_id = e.id)
    ]) x WHERE x IS NOT NULL) AS fs
  FROM employees e
),
del AS (
  SELECT d.id, ARRAY(SELECT DISTINCT x FROM unnest(ARRAY[
      (SELECT factory_id FROM route_f WHERE route_id = d.route_id),
      (SELECT factory_id FROM agent_f WHERE agent_id = d.pickup_agent_id),
      (SELECT fs[1] FROM req WHERE id = d.request_id AND cardinality(fs) = 1),
      (SELECT factory_id FROM est_f WHERE estate_id = d.estate_id)
    ]) x WHERE x IS NOT NULL) AS fs
  FROM fertilizer_deliveries d
),
mov AS (
  SELECT m.id, m.batch_id, ARRAY(SELECT DISTINCT x FROM unnest(ARRAY[
      (SELECT fs[1] FROM req WHERE id = m.linked_request_id AND cardinality(fs) = 1),
      (SELECT factory_id FROM est_f WHERE estate_id = m.estate_id)
    ]) x WHERE x IS NOT NULL) AS fs
  FROM stock_movements m
),
counted (table_name, fs) AS (
  SELECT 'tea_collection_records', fs FROM rec
  UNION ALL
  SELECT 'settlements', ARRAY(SELECT DISTINCT x FROM unnest(ARRAY[
      (SELECT factory_id FROM route_f WHERE route_id = s.route_id),
      (SELECT factory_id FROM est_f WHERE estate_id = s.estate_id)
    ]) x WHERE x IS NOT NULL)
  FROM settlements s
  UNION ALL
  SELECT 'estate_advances', ARRAY(SELECT factory_id FROM est_f WHERE estate_id = a.estate_id)
  FROM estate_advances a
  UNION ALL
  SELECT 'fertilizer_requests', fs FROM req
  UNION ALL
  SELECT 'fertilizer_deliveries', fs FROM del
  UNION ALL
  SELECT 'fertilizer_charges', ARRAY(SELECT DISTINCT x FROM unnest(ARRAY[
      (SELECT fs[1] FROM req WHERE id = c.fertilizer_request_id AND cardinality(fs) = 1),
      (SELECT fs[1] FROM del WHERE id = c.delivery_id AND cardinality(fs) = 1),
      (SELECT factory_id FROM est_f WHERE estate_id = c.estate_id)
    ]) x WHERE x IS NOT NULL)
  FROM fertilizer_charges c
  UNION ALL
  SELECT 'fertilizer_payments', ARRAY(SELECT DISTINCT x FROM unnest(ARRAY[
      (SELECT fs[1] FROM req WHERE id = p.request_id AND cardinality(fs) = 1),
      (SELECT factory_id FROM est_f WHERE estate_id = p.estate_id)
    ]) x WHERE x IS NOT NULL)
  FROM fertilizer_payments p
  UNION ALL
  SELECT 'stock_movements', fs FROM mov
  UNION ALL
  SELECT 'fertilizer_batches', ARRAY(SELECT DISTINCT f FROM mov, unnest(mov.fs) f WHERE mov.batch_id = b.id)
  FROM fertilizer_batches b
  UNION ALL
  SELECT 'employees', fs FROM emp
  UNION ALL
  SELECT 'salary_advances', COALESCE((SELECT fs FROM emp WHERE id = t.employee_id), '{}')
  FROM salary_advances t
  UNION ALL
  SELECT 'employee_attendance', COALESCE((SELECT fs FROM emp WHERE id = t.employee_id), '{}')
  FROM employee_attendance t
  UNION ALL
  SELECT 'payroll_runs', COALESCE((SELECT fs FROM emp WHERE id = t.employee_id), '{}')
  FROM payroll_runs t
  UNION ALL
  SELECT 'pay_rates (employee rows)', COALESCE((SELECT fs FROM emp WHERE id = t.employee_id), '{}')
  FROM pay_rates t WHERE t.scope = 'employee'
  UNION ALL
  SELECT 'pay_adjustments', ARRAY(SELECT factory_id FROM user_f WHERE user_id = t.requested_by_user_id)
  FROM pay_adjustments t
  UNION ALL
  SELECT 'expense_entries', ARRAY(SELECT factory_id FROM user_f WHERE user_id = t.created_by_user_id)
  FROM expense_entries t
  UNION ALL
  SELECT 'complaints', ARRAY(SELECT DISTINCT x FROM unnest(ARRAY[
      (SELECT fs[1] FROM rec WHERE id = t.collection_record_id AND cardinality(fs) = 1),
      (SELECT fs[1] FROM req WHERE id = t.fertilizer_request_id AND cardinality(fs) = 1)
    ]) x WHERE x IS NOT NULL)
  FROM complaints t
  UNION ALL
  SELECT 'grade_correction_requests', COALESCE((SELECT fs FROM rec WHERE id = t.delivery_id), '{}')
  FROM grade_correction_requests t
  UNION ALL
  SELECT 'agent_day_status', ARRAY(SELECT factory_id FROM agent_f WHERE agent_id = t.agent_id)
  FROM agent_day_status t
  UNION ALL
  SELECT 'holiday_requests', ARRAY(SELECT factory_id FROM user_f WHERE user_id = t.requested_by_user_id)
  FROM holiday_requests t
  UNION ALL
  SELECT 'holidays (closures and weekly only)', ARRAY(SELECT factory_id FROM user_f WHERE user_id = t.created_by_user_id)
  FROM holidays t WHERE t.type IN ('closure', 'weekly')
  UNION ALL
  SELECT 'estate_documents', ARRAY(SELECT factory_id FROM est_f WHERE estate_id = t.estate_id)
  FROM estate_documents t
  UNION ALL
  SELECT 'audit_logs (untraced stay empty: platform/system)', ARRAY(SELECT DISTINCT x FROM unnest(ARRAY[
      (SELECT factory_id FROM user_f WHERE user_id = t.user_id),
      (SELECT a.factory_id FROM agent_f a JOIN factory_employees fe ON fe.id = a.employee_id WHERE fe.user_id = t.user_id LIMIT 1)
    ]) x WHERE x IS NOT NULL)
  FROM audit_logs t
),
names (sort_no, table_name) AS (
  VALUES
    (1, 'tea_collection_records'), (2, 'settlements'), (3, 'estate_advances'),
    (4, 'fertilizer_requests'), (5, 'fertilizer_deliveries'), (6, 'fertilizer_charges'),
    (7, 'fertilizer_payments'), (8, 'stock_movements'), (9, 'fertilizer_batches'),
    (10, 'employees'), (11, 'salary_advances'), (12, 'employee_attendance'),
    (13, 'payroll_runs'), (14, 'pay_rates (employee rows)'), (15, 'pay_adjustments'),
    (16, 'expense_entries'), (17, 'complaints'), (18, 'grade_correction_requests'),
    (19, 'agent_day_status'), (20, 'holiday_requests'), (21, 'holidays (closures and weekly only)'),
    (22, 'estate_documents'), (23, 'audit_logs (untraced stay empty: platform/system)')
)
SELECT n.table_name,
       count(c.table_name) AS total_rows,
       count(c.table_name) FILTER (WHERE cardinality(c.fs) = 1) AS traced,
       count(c.table_name) FILTER (WHERE cardinality(c.fs) = 0) AS cannot_trace,
       count(c.table_name) FILTER (WHERE cardinality(c.fs) > 1) AS links_disagree
FROM names n
LEFT JOIN counted c ON c.table_name = n.table_name
GROUP BY n.sort_no, n.table_name
UNION ALL
SELECT 'factories (total_rows = all, traced = active)',
       (SELECT count(*) FROM factories),
       (SELECT count(*) FROM factories WHERE status = 'active'),
       NULL, NULL
UNION ALL
SELECT 'factories with data',
       (SELECT count(*) FROM factories f WHERE EXISTS (
          SELECT 1 FROM refs r
           WHERE (xpath('/row/n/text()',
                        query_to_xml(format('SELECT count(*) AS n FROM public.%I WHERE %I = %s',
                                            r.tbl, r.col, f.id), false, true, '')))[1]::text::int > 0)),
       NULL, NULL, NULL
ORDER BY 1;
