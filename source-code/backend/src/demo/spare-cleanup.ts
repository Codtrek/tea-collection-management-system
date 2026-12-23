/**
 * The demo's spare agent (DEMO_SPARE_AGENT) is a real Active employee, so the app writes rows
 * for him without anyone choosing him — payroll generation makes one for every Active employee.
 * Those rows point at demo data, which would make `seed:demo:reset` refuse. Reset clears them
 * first, but only rows that describe nobody but him. The rules (decided 2026-12-22):
 *
 *  - payroll: only while Pending. A Processed payroll row is a money record and is never deleted:
 *    reset refuses and names the month.
 *  - audit_logs: never (append-only); they may keep mentioning him.
 *  - money decisions (pay rates, pay adjustment lines, salary advances) and his work on real routes
 *    (assignments, collections, fertilizer) are not cleared: they keep blocking the reset with
 *    the usual "rows created outside the seed point at demo data" message.
 */
import { DEMO_SPARE_AGENT } from './demo-plan';

export type SpareKey = 'employee' | 'user' | 'agent';

export interface SpareOwnRows {
  table: string;
  /** the column holding his id */
  column: string;
  of: SpareKey;
  /** extra condition on the rows that may go */
  onlyWhere?: string;
}

/** Rows the app may make that describe only the spare — cleared before reset (Pending payroll only). */
export const SPARE_OWN_ROWS: readonly SpareOwnRows[] = [
  {
    table: 'payroll_runs',
    column: 'employee_id',
    of: 'employee',
    onlyWhere: `status = 'Pending'`,
  },
  { table: 'employee_attendance', column: 'employee_id', of: 'employee' },
  { table: 'employee_rest_days', column: 'employee_id', of: 'employee' },
  { table: 'performance_notes', column: 'employee_id', of: 'employee' },
  { table: 'notifications', column: 'user_id', of: 'user' },
  { table: 'device_push_tokens', column: 'user_id', of: 'user' },
  { table: 'agent_day_status', column: 'agent_id', of: 'agent' },
  { table: 'agent_location_pings', column: 'agent_id', of: 'agent' },
];

/** Never cleared for him, whatever they say — listed so a test can pin it. */
export const NEVER_CLEARED = [
  'audit_logs',
  'pay_rates',
  'pay_adjustment_lines',
  'salary_advances',
  'route_assignments',
  'tea_collection_records',
  'tea_collection_request_assignments',
  'fertilizer_deliveries',
  'fertilizer_dispatches',
] as const;

/** Refusal when the spare is in a Processed payroll; null when reset may go on. */
export function spareRefusal(
  payroll: { period: string; status: string }[],
): string | null {
  const months = [
    ...new Set(
      payroll.filter((p) => p.status === 'Processed').map((p) => p.period),
    ),
  ];
  if (months.length === 0) return null;
  return (
    `Not resetting — ${DEMO_SPARE_AGENT.name} is in the processed payroll for ${months.join(', ')}. ` +
    'A processed money record is never deleted, so the demo data that row points at stays too. ' +
    'Leave the demo in place, or remove that payroll by hand if it was only a test.'
  );
}
