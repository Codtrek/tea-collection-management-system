-- Data for e2e/bank-files.spec.ts. Run it on a LOCAL THROWAWAY database only (after migration:run
-- and seed): it adds last month's settlements and payroll with made-up bank details.
\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE m AS
SELECT to_char((now() AT TIME ZONE 'Asia/Colombo')::date - interval '1 month', 'FMMonth YYYY') AS period;

CREATE TEMP TABLE e AS
SELECT x.id, row_number() OVER (ORDER BY x.id) AS n
  FROM (SELECT DISTINCT estate_id AS id FROM estate_factory_memberships WHERE factory_id = 1) x
  JOIN estates USING (id) JOIN users u ON u.id = estates.owner_id
 WHERE COALESCE(u.name, '') <> '' ORDER BY x.id LIMIT 6;

UPDATE estates SET bank_name = 'Example Bank', bank_branch = 'Example Town',
       bank_account = '00' || lpad((e.n * 11112222)::text, 8, '0'), payment_method = 'bank'
  FROM e WHERE e.id = estates.id;
UPDATE estates SET payment_method = 'cash' WHERE id = (SELECT id FROM e WHERE n = 3);
UPDATE estates SET bank_account = NULL WHERE id = (SELECT id FROM e WHERE n = 4);

INSERT INTO settlements (id, estate_id, estate_name, period, super_rate, normal_rate, gross_amount,
                         transport_cost, status, payout_method, factory_id)
SELECT 'SET-E2E-' || e.n, e.id, estates.name, m.period, 0, 0, 48250.35 * e.n, 1200.10,
       CASE WHEN e.n = 5 THEN 'pending' ELSE 'processed' END, estates.payment_method, 1
  FROM e JOIN estates USING (id), m;

UPDATE employees SET bank_name = 'Example Bank', bank_branch = 'Example Town',
       bank_account = '00' || lpad((id * 1234567)::text, 8, '0'), payment_method = 'bank'
 WHERE factory_id = 1;
-- three processed as bank, one old payslip with no recorded method, one processed as cash (paid by bank now)
INSERT INTO payroll_runs (id, employee_id, employee_name, period, gross, deductions_advances, status, payout_method, factory_id)
SELECT 'PAY-E2E-' || n, id, name, m.period, 61500.50, 2000.25, 'Processed',
       CASE WHEN n <= 3 THEN 'bank' WHEN n = 5 THEN 'cash' END, 1
  FROM (SELECT id, name, row_number() OVER (ORDER BY id) AS n
          FROM employees WHERE factory_id = 1 AND status = 'Active' ORDER BY id LIMIT 5) x, m;
COMMIT;
