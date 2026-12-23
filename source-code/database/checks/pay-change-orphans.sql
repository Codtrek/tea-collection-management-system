-- Read-only check: pay history (pay_rates) left behind by a pay change that was never approved
-- (Administration-Addendum §8). Before fix/pay-change-transaction, an approval that failed after
-- pay_rates were written left those rows while the change stayed pending.
--   psql "$URL" -f source-code/database/checks/pay-change-orphans.sql
-- It only reads and prints counts: no names, rates or amounts.
--
-- Expected on healthy data: every "must be 0" column = 0.
-- A non-zero "must be 0" count means pay history that payroll would use, written by a change
-- nobody approved. Fixing it is a separate decision; this script changes nothing.

BEGIN READ ONLY;

\echo '== Pay changes by status, and the pay_rates rows pointing at them =='
SELECT a.status,
       count(DISTINCT a.id)  AS changes,
       count(r.id)           AS pay_rates_rows
  FROM pay_adjustments a
  LEFT JOIN pay_rates r ON r.adjustment_id = a.id
 GROUP BY a.status
 ORDER BY a.status;

\echo '== Problems =='
SELECT
  -- rows written by a change that is still pending or was rejected
  (SELECT count(*) FROM pay_rates r JOIN pay_adjustments a ON a.id = r.adjustment_id
    WHERE a.status <> 'approved')                                             AS rows_from_unapproved_must_be_0,
  (SELECT count(DISTINCT a.id) FROM pay_rates r JOIN pay_adjustments a ON a.id = r.adjustment_id
    WHERE a.status <> 'approved')                                             AS unapproved_changes_with_rows_must_be_0,
  -- of those, rows already in force today (payroll uses them now)
  (SELECT count(*) FROM pay_rates r JOIN pay_adjustments a ON a.id = r.adjustment_id
    WHERE a.status <> 'approved' AND r.effective_date <= current_date)        AS of_which_in_force_today,
  -- source says "adjustment" but no change is linked (the FK can't say which change wrote it)
  (SELECT count(*) FROM pay_rates
    WHERE source = 'adjustment' AND adjustment_id IS NULL)                    AS adjustment_rows_without_change_must_be_0,
  -- a row linked to a change but not marked as coming from one
  (SELECT count(*) FROM pay_rates
    WHERE adjustment_id IS NOT NULL AND source <> 'adjustment')               AS linked_rows_wrong_source_must_be_0,
  -- an approved change always writes at least one row
  (SELECT count(*) FROM pay_adjustments a
    WHERE a.status = 'approved'
      AND NOT EXISTS (SELECT 1 FROM pay_rates r WHERE r.adjustment_id = a.id)) AS approved_without_rows_must_be_0;

ROLLBACK;
