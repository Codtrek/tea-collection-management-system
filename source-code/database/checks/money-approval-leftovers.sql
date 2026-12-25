-- Read-only check: what two money decisions made at the same moment could have left behind
-- (fix/money-approval-locks). Before that branch, approve + reject (or two approvals, or two
-- repayments) at the same moment could both go through.
--   psql "$URL" -f source-code/database/checks/money-approval-leftovers.sql
-- It only reads and prints counts: no names, amounts or ids.
--
-- Expected on healthy data: every "must be 0" column = 0.
-- "for review" columns can be legitimate (a month processed in two runs after an exclusion) and
-- only say where to look. Fixing anything found is a separate decision; this script changes nothing.

BEGIN READ ONLY;

\echo '== Recovered more than was lent =='
SELECT
  -- salary advances: recoveries (payroll + cash) add up to more than the advance
  (SELECT count(*) FROM (
     SELECT a.id
       FROM salary_advances a
       JOIN advance_recoveries r ON r.advance_id = a.id
      GROUP BY a.id, a.amount
     HAVING sum(r.amount) > a.amount) x)                                       AS salary_over_recovered_must_be_0,
  -- estate advances: the same
  (SELECT count(*) FROM (
     SELECT a.id
       FROM estate_advances a
       JOIN estate_advance_recoveries r ON r.advance_id = a.id
      GROUP BY a.id, a.amount
     HAVING sum(r.amount) > a.amount) x)                                       AS estate_over_recovered_must_be_0;

\echo '== Fertilizer stock reserved for more than was approved =='
SELECT
  (SELECT count(*) FROM (
     SELECT q.id
       FROM fertilizer_requests q
       JOIN fertilizer_allocations l ON l.request_id = q.id
      WHERE l.state IN ('active', 'picked')
      GROUP BY q.id, q.approved_qty_kg
     HAVING sum(l.qty_kg) > coalesce(q.approved_qty_kg, 0)) x)                 AS requests_over_reserved_must_be_0,
  -- a rejected or cancelled request still holding stock
  (SELECT count(DISTINCT q.id)
     FROM fertilizer_requests q
     JOIN fertilizer_allocations l ON l.request_id = q.id
    WHERE l.state = 'active' AND q.status IN ('Rejected', 'Cancelled'))        AS closed_requests_holding_stock_must_be_0;

\echo '== Decided more than once (audit rows per record) =='
SELECT
  -- a salary advance is approved or rejected once
  (SELECT count(*) FROM (
     SELECT record FROM audit_logs
      WHERE action ~ '^(Approved|Rejected) advance Rs\.'
      GROUP BY record HAVING count(*) > 1) x)                                  AS salary_advances_decided_twice_must_be_0,
  -- the Officer's decision on a fertilizer request is made once
  (SELECT count(*) FROM (
     SELECT record FROM audit_logs
      WHERE action IN ('Approved fertilizer request',
                       'Partially approved fertilizer request',
                       'Rejected fertilizer request')
      GROUP BY record HAVING count(*) > 1) x)                                  AS fertilizer_decided_twice_must_be_0,
  -- and the Factory Manager's, once
  (SELECT count(*) FROM (
     SELECT record FROM audit_logs
      WHERE action IN ('Manager approved fertilizer request',
                       'Manager rejected fertilizer request')
      GROUP BY record HAVING count(*) > 1) x)                                  AS fertilizer_manager_decided_twice_must_be_0;

\echo '== Runs recorded more than once for the same month (for review) =='
SELECT
  (SELECT count(*) FROM (
     SELECT record FROM audit_logs
      WHERE action = 'Processed payroll run'
      GROUP BY record HAVING count(*) > 1) x)                                  AS payroll_months_with_2plus_runs_for_review,
  (SELECT count(*) FROM (
     SELECT split_part(record, ' · ', 2) FROM audit_logs
      WHERE action = 'Processed settlement run'
      GROUP BY 1 HAVING count(*) > 1) x)                                       AS settlement_months_with_2plus_runs_for_review;

ROLLBACK;
