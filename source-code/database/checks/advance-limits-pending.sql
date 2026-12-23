-- Read-only check for the advance limits (System Settings Part 2, PR 2; Salary-Advances-Addendum §6,
-- Estate-Owner-Advances-Addendum §4.8). No migration goes with it: run it ONCE on the Azure COPY
-- before merge, so we know how many approvers will meet a refusal on requests made before the
-- release:  psql "$COPY_URL" -f source-code/database/checks/advance-limits-pending.sql
--
-- It only reads and prints COUNTS: no names, ids or amounts. The figures are the stored
-- settings, or the code's placeholder defaults (Rs. 50,000 / 50% of last processed gross /
-- Rs. 100,000) where a setting is unset or out of range, exactly as the backend reads them.
--
-- Salary: every Pending request is checked again at approval with today's numbers. A request
-- counts in each rule it breaks; pending_any_refusal counts each request once.
-- Estate: already-issued advances are never re-checked; those two counts are for information.

BEGIN READ ONLY;

\echo '== The figures in use (stored, or the placeholder default) =='
WITH pay AS (SELECT value FROM system_settings WHERE key = 'payroll'),
     est AS (SELECT value FROM system_settings WHERE key = 'estateAdvances')
SELECT
  COALESCE((SELECT (value->>'advanceMaxAmount')::numeric FROM pay
             WHERE jsonb_typeof(value->'advanceMaxAmount') = 'number'
               AND (value->>'advanceMaxAmount')::numeric > 0
               AND (value->>'advanceMaxAmount')::numeric <= 10000000), 50000)  AS salary_max_amount,
  COALESCE((SELECT (value->>'advanceMaxPctOfGross')::numeric FROM pay
             WHERE jsonb_typeof(value->'advanceMaxPctOfGross') = 'number'
               AND (value->>'advanceMaxPctOfGross')::numeric > 0
               AND (value->>'advanceMaxPctOfGross')::numeric <= 100), 50)       AS salary_max_pct_of_gross,
  COALESCE((SELECT (value->>'maxAmount')::numeric FROM est
             WHERE jsonb_typeof(value->'maxAmount') = 'number'
               AND (value->>'maxAmount')::numeric > 0
               AND (value->>'maxAmount')::numeric <= 10000000), 100000)        AS estate_max_amount;

\echo '== Pending salary advance requests that will meet a refusal at approval (counts only) =='
WITH pay AS (SELECT value FROM system_settings WHERE key = 'payroll'),
s AS (
  SELECT
    COALESCE((SELECT (value->>'advanceMaxAmount')::numeric FROM pay
               WHERE jsonb_typeof(value->'advanceMaxAmount') = 'number'
                 AND (value->>'advanceMaxAmount')::numeric > 0
                 AND (value->>'advanceMaxAmount')::numeric <= 10000000), 50000) AS max_amount,
    COALESCE((SELECT (value->>'advanceMaxPctOfGross')::numeric FROM pay
               WHERE jsonb_typeof(value->'advanceMaxPctOfGross') = 'number'
                 AND (value->>'advanceMaxPctOfGross')::numeric > 0
                 AND (value->>'advanceMaxPctOfGross')::numeric <= 100), 50)      AS pct
),
recovered AS (
  SELECT advance_id, COALESCE(sum(amount) FILTER (WHERE status = 'recovered'), 0) AS rec
    FROM advance_recoveries
   GROUP BY advance_id
),
-- open = still waiting for a decision, or approved with a balance left
open_adv AS (
  SELECT a.id, a.employee_id
    FROM salary_advances a
    LEFT JOIN recovered r ON r.advance_id = a.id
   WHERE a.status = 'Pending'
      OR (a.status = 'Approved' AND round(a.amount - COALESCE(r.rec, 0), 2) > 0)
),
-- the latest processed month that paid something (rows left out of a run never count)
last_gross AS (
  SELECT DISTINCT ON (employee_id) employee_id, gross
    FROM payroll_runs
   WHERE status = 'Processed' AND excluded_reason IS NULL AND gross > 0
   ORDER BY employee_id, to_date(period, 'FMMonth YYYY') DESC
),
p AS (
  SELECT a.id,
         e.status <> 'Active' AS inactive,
         EXISTS (SELECT 1 FROM open_adv o
                  WHERE o.employee_id = a.employee_id AND o.id <> a.id) AS second_open,
         a.amount > CASE WHEN g.gross IS NULL THEN s.max_amount
                         ELSE least(s.max_amount, floor(g.gross * s.pct / 100)) END AS over_cap
    FROM salary_advances a
    JOIN employees e ON e.id = a.employee_id
    CROSS JOIN s
    LEFT JOIN last_gross g ON g.employee_id = a.employee_id
   WHERE a.status = 'Pending'
)
SELECT count(*)                                                    AS pending_total,
       count(*) FILTER (WHERE inactive)                            AS pending_inactive_employee,
       count(*) FILTER (WHERE second_open)                         AS pending_second_open,
       count(*) FILTER (WHERE over_cap)                            AS pending_over_cap,
       count(*) FILTER (WHERE inactive OR second_open OR over_cap) AS pending_any_refusal
  FROM p;

\echo '== Estate owner advances already issued (information only: never re-checked) =='
WITH est AS (SELECT value FROM system_settings WHERE key = 'estateAdvances'),
s AS (
  SELECT COALESCE((SELECT (value->>'maxAmount')::numeric FROM est
                    WHERE jsonb_typeof(value->'maxAmount') = 'number'
                      AND (value->>'maxAmount')::numeric > 0
                      AND (value->>'maxAmount')::numeric <= 10000000), 100000) AS max_amount
),
recovered AS (
  SELECT advance_id, COALESCE(sum(amount) FILTER (WHERE status = 'recovered'), 0) AS rec
    FROM estate_advance_recoveries
   GROUP BY advance_id
),
open_adv AS (
  SELECT a.id, a.estate_id, a.amount
    FROM estate_advances a
    LEFT JOIN recovered r ON r.advance_id = a.id
   WHERE round(a.amount - COALESCE(r.rec, 0), 2) > 0
)
SELECT (SELECT count(*) FROM open_adv)                                     AS open_estate_advances,
       (SELECT count(*) FROM (SELECT estate_id FROM open_adv
                               GROUP BY estate_id HAVING count(*) > 1) x)  AS estates_with_more_than_one_open_advance,
       (SELECT count(*) FROM open_adv, s WHERE open_adv.amount > s.max_amount) AS open_estate_advances_over_max;

ROLLBACK;
