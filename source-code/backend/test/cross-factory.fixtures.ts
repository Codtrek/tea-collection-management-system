/**
 * Cross-factory sweep fixtures (multi-factory separation).
 *
 * Every `:param` of a factory or agent route maps to a lookup. A lookup's SQL returns one id,
 * in the form the route takes, of a row that belongs to factory `$1`. The sweep signs in as
 * factory B and calls the route with A's id; the answer must not be A's data.
 *
 * Links follow the trace check (`check-factory-trace.sql`): routes, agents, an estate's approved
 * link, staff → factory_employees, fertilizer_requests.factory_id, parent rows.
 *
 * `shared` lookups are rows every factory uses (none left: since M2, F8a, prices, rates and
 * categories belong to one factory each).
 *
 * `factory-scope.coverage.spec.ts` fails if a factory or agent route has a param without a rule.
 */

export interface Lookup {
  /** One row, one column `id` (text), belonging to factory $1. */
  sql: string;
  shared?: true;
}

const staff = `SELECT user_id FROM factory_employees WHERE factory_id = $1`;
const approvedEstates = `SELECT estate_id FROM estate_factory_memberships WHERE factory_id = $1 AND status = 'approved'`;
const employees = `SELECT e.id FROM employees e
  WHERE e.user_id IN (${staff})
     OR e.id IN (SELECT hr_employee_id FROM collection_agents WHERE factory_id = $1)`;
const records = `SELECT r.id FROM tea_collection_records r JOIN routes ro ON ro.id = r.route_id WHERE ro.factory_id = $1`;

const pad = (col: string) => `lpad(${col}::text, 4, '0')`;

export const LOOKUPS = {
  route: {
    sql: `SELECT id::text AS id FROM routes WHERE factory_id = $1 ORDER BY id LIMIT 1`,
  },
  membership: {
    sql: `SELECT id::text AS id FROM estate_factory_memberships WHERE factory_id = $1 ORDER BY id LIMIT 1`,
  },
  estate: {
    sql: `SELECT 'EST-' || ${pad('estate_id')} AS id FROM (${approvedEstates}) e ORDER BY estate_id LIMIT 1`,
  },
  agent: {
    sql: `SELECT id::text AS id FROM collection_agents WHERE factory_id = $1 ORDER BY id LIMIT 1`,
  },
  agentEmployee: {
    sql: `SELECT 'EMP-' || ${pad('hr_employee_id')} AS id FROM collection_agents
          WHERE factory_id = $1 AND hr_employee_id IS NOT NULL ORDER BY id LIMIT 1`,
  },
  employee: {
    sql: `SELECT 'EMP-' || ${pad('id')} AS id FROM (${employees}) e ORDER BY id LIMIT 1`,
  },
  staffUser: {
    sql: `SELECT 'USR-' || ${pad('user_id')} AS id FROM factory_employees WHERE factory_id = $1 ORDER BY user_id LIMIT 1`,
  },
  collection: { sql: `SELECT id FROM (${records}) r ORDER BY id LIMIT 1` },
  correction: {
    sql: `SELECT id::text AS id FROM grade_correction_requests WHERE delivery_id IN (${records}) ORDER BY id LIMIT 1`,
  },
  // weight complaints (#208), as the route takes them: 'C-<id>'
  complaint: {
    sql: `SELECT 'C-' || id AS id FROM complaints WHERE factory_id = $1 AND type = 'weight_mismatch' ORDER BY id LIMIT 1`,
  },
  coverRequest: {
    sql: `SELECT id::text AS id FROM route_assignments WHERE factory_id = $1 AND type = 'COVER' ORDER BY id LIMIT 1`,
  },
  fertilizerDelivery: {
    sql: `SELECT d.id::text AS id FROM fertilizer_deliveries d
          JOIN fertilizer_requests q ON q.id = d.request_id WHERE q.factory_id = $1 ORDER BY d.id LIMIT 1`,
  },
  scheduleOverride: {
    sql: `SELECT o.id::text AS id FROM route_schedule_overrides o
          JOIN routes r ON r.id = o.route_id WHERE r.factory_id = $1 ORDER BY o.id LIMIT 1`,
  },
  // money (F4): each of these rows carries its own factory_id since M1
  salaryAdvance: {
    sql: `SELECT id FROM salary_advances WHERE factory_id = $1 ORDER BY id LIMIT 1`,
  },
  salaryReschedule: {
    sql: `SELECT x.id::text AS id FROM advance_reschedules x
          JOIN salary_advances a ON a.id = x.advance_id WHERE a.factory_id = $1 ORDER BY x.id LIMIT 1`,
  },
  payAdjustment: {
    sql: `SELECT id::text AS id FROM pay_adjustments WHERE factory_id = $1 ORDER BY id LIMIT 1`,
  },
  estateAdvance: {
    sql: `SELECT id FROM estate_advances WHERE factory_id = $1 ORDER BY id LIMIT 1`,
  },
  estateReschedule: {
    sql: `SELECT x.id::text AS id FROM estate_advance_reschedules x
          JOIN estate_advances a ON a.id = x.advance_id WHERE a.factory_id = $1 ORDER BY x.id LIMIT 1`,
  },
  settlement: {
    sql: `SELECT id FROM settlements WHERE factory_id = $1 ORDER BY id LIMIT 1`,
  },
  // F5: batches, closures and holiday requests carry their own factory_id since M1
  batch: {
    sql: `SELECT 'FB-' || ${pad('id')} AS id FROM fertilizer_batches WHERE factory_id = $1 ORDER BY id LIMIT 1`,
  },
  fertilizerRequest: {
    sql: `SELECT 'FR-' || extract(year FROM created_at)::int || '-' || ${pad('id')} AS id
          FROM fertilizer_requests WHERE factory_id = $1 ORDER BY id LIMIT 1`,
  },
  closure: {
    sql: `SELECT id::text AS id FROM holidays
          WHERE type = 'closure' AND factory_id = $1 AND cancelled_at IS NULL ORDER BY id LIMIT 1`,
  },
  holidayRequest: {
    sql: `SELECT id::text AS id FROM holiday_requests
          WHERE factory_id = $1 AND status = 'pending' ORDER BY id LIMIT 1`,
  },
  declareGroup: {
    sql: `SELECT declare_group AS id FROM holidays
          WHERE declare_group IS NOT NULL AND factory_id = $1 AND cancelled_at IS NULL
          ORDER BY id LIMIT 1`,
  },
  expense: {
    sql: `SELECT id FROM expense_entries WHERE factory_id = $1 ORDER BY id LIMIT 1`,
  },
  gradeRate: {
    sql: `SELECT id FROM grade_rates WHERE factory_id = $1 ORDER BY id LIMIT 1`,
  },
  transportRate: {
    sql: `SELECT id::text AS id FROM transport_rates WHERE factory_id = $1 ORDER BY id LIMIT 1`,
  },
  fertilizerPrice: {
    sql: `SELECT id::text AS id FROM fertilizer_item_prices WHERE factory_id = $1 ORDER BY id LIMIT 1`,
  },
  supplyItem: {
    sql: `SELECT id::text AS id FROM supply_items WHERE factory_id = $1 ORDER BY id LIMIT 1`,
  },
  collectionRequest: {
    sql: `SELECT id::text AS id FROM tea_collection_requests WHERE factory_id = $1 ORDER BY id LIMIT 1`,
  },
  notification: {
    sql: `SELECT id::text AS id FROM notifications
          WHERE factory_id = $1 AND user_id IN (${staff}) ORDER BY id LIMIT 1`,
  },
  bankFile: {
    sql: `SELECT id::text AS id FROM bank_payment_files WHERE factory_id = $1 ORDER BY id LIMIT 1`,
  },
  bankLeftOut: {
    sql: `SELECT id::text AS id FROM bank_payment_choices
          WHERE factory_id = $1 AND choice = 'left_out' AND undone_at IS NULL ORDER BY id LIMIT 1`,
  },
  bankAdded: {
    sql: `SELECT id::text AS id FROM bank_payment_choices
          WHERE factory_id = $1 AND choice = 'added' AND undone_at IS NULL ORDER BY id LIMIT 1`,
  },
  expenseCategory: {
    sql: `SELECT id::text AS id FROM expense_categories WHERE factory_id = $1 ORDER BY id LIMIT 1`,
  },
} satisfies Record<string, Lookup>;

export type LookupName = keyof typeof LOOKUPS;

/** A param that isn't a record id (a date, a type name): any valid value will do. */
export type ParamRule =
  | { path: RegExp; param: string; lookup: LookupName }
  | { path: RegExp; param: string; value: string };

/** First match wins. `path` is matched against the full route template, e.g. `/routes/:id/map`. */
export const PARAM_RULES: ParamRule[] = [
  { path: /^\/routes\/:id/, param: 'id', lookup: 'route' },
  {
    path: /^\/employees\/:id\/route-assignments$/,
    param: 'id',
    lookup: 'agentEmployee',
  },
  { path: /^\/estate-memberships\/:id/, param: 'id', lookup: 'membership' },
  { path: /^\/estates\/:id/, param: 'id', lookup: 'estate' },
  { path: /^\/estates\/advances\/:aid/, param: 'aid', lookup: 'estateAdvance' },
  {
    path: /^\/estates\/advances\/:aid\/reschedules\/:rid$/,
    param: 'rid',
    lookup: 'estateReschedule',
  },
  {
    path: /^\/estates\/settlements\/:sid$/,
    param: 'sid',
    lookup: 'settlement',
  },
  {
    path: /^\/estates\/settlements\/deliveries\/:deliveryId/,
    param: 'deliveryId',
    lookup: 'collection',
  },
  {
    path: /^\/collections\/corrections\/:requestId/,
    param: 'requestId',
    lookup: 'correction',
  },
  {
    path: /^\/collections\/complaints\/:complaintId/,
    param: 'complaintId',
    lookup: 'complaint',
  },
  { path: /^\/collections\/:id/, param: 'id', lookup: 'collection' },
  {
    path: /^\/dispatch\/me\/cover-requests\/:id/,
    param: 'id',
    lookup: 'coverRequest',
  },
  {
    path: /^\/dispatch\/me\/fertilizer\/:deliveryId/,
    param: 'deliveryId',
    lookup: 'fertilizerDelivery',
  },
  {
    path: /^\/dispatch\/me\/collection-requests\/:id/,
    param: 'id',
    lookup: 'collectionRequest',
  },
  { path: /^\/dispatch\/routes\/:id/, param: 'id', lookup: 'route' },
  {
    path: /^\/dispatch\/routes\/:id\/schedule\/overrides\/:overrideId$/,
    param: 'overrideId',
    lookup: 'scheduleOverride',
  },
  { path: /^\/dispatch\/agents\/:id/, param: 'id', lookup: 'agent' },
  { path: /^\/dispatch\/estates\/:id/, param: 'id', lookup: 'estate' },
  { path: /^\/employees\/advances\/:id/, param: 'id', lookup: 'salaryAdvance' },
  {
    path: /^\/employees\/advances\/:id\/reschedules\/:rid/,
    param: 'rid',
    lookup: 'salaryReschedule',
  },
  {
    path: /^\/employees\/pay-adjustments\/:aid/,
    param: 'aid',
    lookup: 'payAdjustment',
  },
  { path: /^\/employees\/:id/, param: 'id', lookup: 'employee' },
  { path: /^\/performance\/employees\/:id/, param: 'id', lookup: 'employee' },
  {
    path: /^\/performance\/employees\/:id\/drill\/:measure$/,
    param: 'measure',
    value: 'attendance',
  },
  { path: /^\/admin\/users\/:id/, param: 'id', lookup: 'staffUser' },
  { path: /^\/admin\/grade-rates\/:id/, param: 'id', lookup: 'gradeRate' },
  {
    path: /^\/admin\/transport-rates\/:id/,
    param: 'id',
    lookup: 'transportRate',
  },
  { path: /^\/fertilizer\/batches\/:id/, param: 'id', lookup: 'batch' },
  {
    path: /^\/fertilizer\/requests\/:id/,
    param: 'id',
    lookup: 'fertilizerRequest',
  },
  {
    path: /^\/fertilizer\/prices\/:id/,
    param: 'id',
    lookup: 'fertilizerPrice',
  },
  { path: /^\/fertilizer\/items\/:id/, param: 'id', lookup: 'supplyItem' },
  { path: /^\/holidays\/requests\/:id/, param: 'id', lookup: 'holidayRequest' },
  {
    path: /^\/holidays\/rest-days\/:employeeId$/,
    param: 'employeeId',
    lookup: 'employee',
  },
  {
    path: /^\/holidays\/declared\/:group$/,
    param: 'group',
    lookup: 'declareGroup',
  },
  { path: /^\/holidays\/day\/:date$/, param: 'date', value: '2026-01-05' },
  { path: /^\/holidays\/types\/:type$/, param: 'type', value: 'closure' },
  { path: /^\/holidays\/:id$/, param: 'id', lookup: 'closure' },
  {
    path: /^\/reports\/expense-categories\/:id$/,
    param: 'id',
    lookup: 'expenseCategory',
  },
  { path: /^\/reports\/expenses\/:id$/, param: 'id', lookup: 'expense' },
  { path: /^\/notifications\/:id\/read$/, param: 'id', lookup: 'notification' },
  {
    path: /^\/bank-files\/left-out\/:leftOutId/,
    param: 'leftOutId',
    lookup: 'bankLeftOut',
  },
  {
    path: /^\/bank-files\/added\/:addedId/,
    param: 'addedId',
    lookup: 'bankAdded',
  },
  { path: /^\/bank-files\/:id/, param: 'id', lookup: 'bankFile' },
];

/** The rule for one param of one route template, or undefined. */
export function ruleFor(path: string, param: string): ParamRule | undefined {
  return PARAM_RULES.find((r) => r.param === param && r.path.test(path));
}

/** `:name` params of a route template, in order. */
export function paramsOf(path: string): string[] {
  return [...path.matchAll(/:([A-Za-z]+)/g)].map((m) => m[1]);
}

/** Runs a lookup for factory `factoryId`; undefined when that factory has no such row. */
export async function lookupId(
  query: (sql: string, params: unknown[]) => Promise<Array<{ id: string }>>,
  name: LookupName,
  factoryId: number,
): Promise<string | undefined> {
  const l: Lookup = LOOKUPS[name];
  const rows = await query(l.sql, l.shared ? [] : [factoryId]);
  return rows[0]?.id;
}
