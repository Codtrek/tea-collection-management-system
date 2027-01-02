/**
 * Cross-factory sweep (multi-factory separation).
 *
 * Signs in as factory B's Administrator (and B's agent) and calls every route in a switched-on
 * area (`SCOPE_ENFORCED`) with factory A's ids. Nothing of A's may come back, and nothing of A's
 * may change:
 * - a route that takes an id answers 400, 403 or 404, or an empty answer (the same as for an
 *   id that doesn't exist), never A's record. In an area listed in `STRICT_404`, only 404 is
 *   accepted, asked by a B user who may do the action and with a valid body, so nothing but
 *   the factory check can refuse it;
 * - a list answers without any of A's names or ids;
 * - after the sweep, A's rows in the separated tables are byte-for-byte the same.
 *
 * Needs a LOCAL database with `migration:run`, `seed` and `seed:second-factory`, Redis, and
 * DATABASE_URL set explicitly (it refuses any other host). Run: `npm run test:e2e -- cross-factory`.
 */
import { randomBytes } from 'crypto';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { Client } from 'pg';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { defaultMatrix } from '../src/auth/default-permissions';
import { CloudinaryService } from '../src/cloudinary/cloudinary.service';
import { SCOPE_ENFORCED } from '../src/auth/factory-scope';
import { PORTAL_INBOX_TYPES } from '../src/inbox/inbox-types';
import { readDevPassword } from '../src/demo/dev-password';
import { localDate } from '../src/dispatch/dispatch-map';
import {
  SECOND_FACTORY_NAME,
  SECOND_FACTORY_USERS,
} from '../src/demo/seed-second-factory';
import {
  assertLocalDatabaseUrl,
  assertLocalServer,
} from '../src/local-db-guard';
import { lookupId, paramsOf, ruleFor } from './cross-factory.fixtures';
import { loadRoutes, type RouteInfo } from './route-walk';

jest.setTimeout(120_000);

/** Marks the two rows this test adds for factory A, so a rerun finds them again. */
const SWEEP_TAG = 'cross-factory sweep (test row)';

/** Tables the switched-on areas own; A's rows in them must not change. */
const GUARDED_TABLES = [
  'routes',
  'route_assignments',
  'route_pending_stop_changes',
  'estates',
  'estate_factory_memberships',
  'collection_agents',
  // the agent's collection requests (#182, area dispatch since F3)
  'tea_collection_requests',
  'tea_collection_request_assignments',
  // dispatch (F3): schedules, day status and absences, fertilizer the agents carry
  'route_schedule_weekdays',
  'route_schedule_overrides',
  'agent_day_status',
  'employee_attendance',
  'fertilizer_deliveries',
  // collections (F2)
  'tea_collection_records',
  'delivery_grade_lines',
  'delivery_grade_revisions',
  'grade_correction_requests',
  'grading_notifications',
  'settlement_adjustments',
  'complaints',
  // money (F4): rows that hang on an advance, a settlement or a request of A's
  'advance_recoveries',
  'advance_reschedules',
  'estate_advance_recoveries',
  'estate_advance_reschedules',
  'settlement_delivery_exclusions',
  'pay_adjustment_lines',
  'pay_rates',
  'fertilizer_requests',
  'fertilizer_charges',
  'fertilizer_payments',
  // people, fertilizer and holidays (F5): rows that hang on an employee, a batch or a request
  'employee_rest_days',
  'performance_notes',
  'fertilizer_allocations',
  'fertilizer_request_events',
  'fertilizer_notifications',
  'holidays',
  'holiday_requests',
  // F8a: the platform-wide keys stay here; no factory's change may touch them
  'system_settings',
  'bank_payment_files',
  'bank_payment_file_lines',
  'bank_payment_choices',
  'bank_file_settings',
];

/**
 * Routes of a switched-on area the sweep doesn't call, with the reason. Public holidays are
 * shared by every factory: they aren't a factory's records.
 */
const SHARED_CALENDAR = 'public holidays are shared by every factory';
const NOT_SWEPT: Record<string, string> = {
  'GET /holidays/import/google': `${SHARED_CALENDAR} (and it reads the public feed)`,
  'GET /holidays/import/resync': SHARED_CALENDAR,
};

/**
 * Routes whose param is not a record (a date, or a holiday type's name, which every factory has
 * its own row for since F8a): checked like a list, for what they show. B changing its own
 * holiday type is tested below, with A's rows hashed.
 */
const PARAM_NOT_A_RECORD = new Set([
  'GET /holidays/day/:date',
  'PATCH /holidays/types/:type',
]);

type Caller = 'factory' | 'officer' | 'manager' | 'agent';

/**
 * Areas where another factory's record must answer exactly 404 (#235), from F2 on. For each
 * route: who asks (a B user with the permission for it) and a body that passes validation.
 */
const STRICT_404: Partial<
  Record<string, Record<string, { as: Caller; body?: object }>>
> = {
  collections: {
    'GET /collections/:id': { as: 'factory' },
    'GET /collections/:id/grading-context': { as: 'factory' },
    'GET /collections/:id/revisions': { as: 'factory' },
    'GET /collections/:id/corrections': { as: 'factory' },
    'PUT /collections/:id': {
      as: 'officer',
      body: { weightKg: 100, date: '2026-08-10' },
    },
    'PUT /collections/:id/grade-lines': {
      as: 'officer',
      body: { lines: [{ grade: 'Super', weightKg: 10 }], reason: 'sweep' },
    },
    'POST /collections/:id/finalize': { as: 'officer' },
    'POST /collections/:id/corrections': {
      as: 'officer',
      body: { lines: [{ grade: 'Super', weightKg: 10 }], reason: 'sweep' },
    },
    'POST /collections/corrections/:requestId/approve': {
      as: 'manager',
      body: { note: 'sweep' },
    },
    'POST /collections/corrections/:requestId/reject': {
      as: 'manager',
      body: { note: 'sweep' },
    },
    'POST /collections/:id/notification/resend': { as: 'officer' },
    // weight complaints (#208): Collections view to read, edit to raise and acknowledge, approve
    // to resolve (B's Administrator)
    'GET /collections/complaints/:complaintId': { as: 'factory' },
    'POST /collections/complaints/:complaintId/acknowledge': { as: 'officer' },
    'POST /collections/complaints/:complaintId/resolve': {
      as: 'factory',
      body: { note: 'sweep' },
    },
    'POST /collections/:id/complaints': {
      as: 'officer',
      body: { description: 'sweep' },
    },
  },
  // F3: the portal's dispatch board (B's Administrator may do all of it) and the agent app
  dispatch: {
    'GET /dispatch/routes/:id/cover-candidates': { as: 'factory' },
    'GET /dispatch/routes/:id/agent': { as: 'factory' },
    'GET /dispatch/estates/:id/route-agent': { as: 'factory' },
    'POST /dispatch/agents/:id/absence': {
      as: 'factory',
      body: { reason: 'sweep' },
    },
    'DELETE /dispatch/agents/:id/absence': { as: 'factory' },
    'POST /dispatch/routes/:id/reassign': {
      as: 'factory',
      body: { agentId: 1, scope: 'today' },
    },
    'GET /dispatch/routes/:id/schedule': { as: 'factory' },
    'PUT /dispatch/routes/:id/schedule/weekdays': {
      as: 'factory',
      body: { weekdays: [1, 4] },
    },
    'POST /dispatch/routes/:id/schedule/overrides': {
      as: 'factory',
      body: { date: '2099-03-02', kind: 'ADD', reason: 'sweep' },
    },
    'POST /dispatch/routes/:id/schedule/move': {
      as: 'factory',
      body: { fromDate: '2099-03-03', toDate: '2099-03-04', reason: 'sweep' },
    },
    'DELETE /dispatch/routes/:id/schedule/overrides/:overrideId': {
      as: 'factory',
    },
    'POST /dispatch/me/cover-requests/:id/accept': { as: 'agent' },
    'POST /dispatch/me/cover-requests/:id/decline': { as: 'agent' },
    'POST /dispatch/me/fertilizer/:deliveryId/pickup': {
      as: 'agent',
      body: {
        qtyKg: 10,
        recordedAt: '2026-08-10T04:00:00.000Z',
        syncKey: 'sweep-pickup',
      },
    },
    'POST /dispatch/me/fertilizer/:deliveryId/delivered': {
      as: 'agent',
      body: {
        deliveredQtyKg: 10,
        ownerName: 'Sweep Owner',
        ownerConfirmed: true,
        photo: { takenAt: '2026-08-10T04:00:00.000Z' },
        recordedAt: '2026-08-10T04:00:00.000Z',
        syncKey: 'sweep-delivered',
      },
    },
    'POST /dispatch/me/fertilizer/:deliveryId/failed': {
      as: 'agent',
      body: {
        reason: 'owner_not_available',
        recordedAt: '2026-08-10T04:00:00.000Z',
        syncKey: 'sweep-failed',
      },
    },
    'POST /dispatch/me/collection-requests/:id/accept': { as: 'agent' },
    'POST /dispatch/me/collection-requests/:id/reject': {
      as: 'agent',
      body: { reason: 'sweep' },
    },
    'POST /dispatch/me/collection-requests/:id/collect': {
      as: 'agent',
      body: {
        weightKg: 12.5,
        ownerConfirmed: true,
        photoUri: 'file:///cross-factory-sweep.jpg',
      },
    },
  },
  // F4: B's Administrator approves advances and pay changes; B's Officer records; B's Manager
  // gives the fertilizer sign-off and excludes deliveries (the default permissions)
  money: {
    'GET /employees/advances/:id': { as: 'factory' },
    'POST /employees/advances/:id/reschedules': {
      as: 'officer',
      body: { installmentAmount: 1000, startMonth: '2099-01', note: 'sweep' },
    },
    'PATCH /employees/advances/:id/reschedules/:rid/decide': {
      as: 'factory',
      body: { decision: 'reject', reason: 'sweep' },
    },
    'POST /employees/advances/:id/repayments': {
      as: 'officer',
      body: { amount: 100, paidOn: '2026-08-10', reference: 'SWEEP' },
    },
    'PATCH /employees/advances/:id/decide': {
      as: 'factory',
      body: { decision: 'reject', reason: 'sweep' },
    },
    'PATCH /employees/pay-adjustments/:aid/decide': {
      as: 'factory',
      body: { decision: 'reject', reason: 'sweep' },
    },
    'GET /estates/advances/:aid': { as: 'factory' },
    'POST /estates/advances/:aid/reschedules': {
      as: 'officer',
      body: { installmentAmount: 1000, startMonth: '2099-01', note: 'sweep' },
    },
    'PATCH /estates/advances/:aid/reschedules/:rid': {
      as: 'factory',
      body: { decision: 'reject', reason: 'sweep' },
    },
    'POST /estates/advances/:aid/repayments': {
      as: 'officer',
      body: {
        kind: 'cash',
        amount: 100,
        paidOn: '2026-08-10',
        reference: 'SWEEP',
      },
    },
    'POST /estates/settlements/deliveries/:deliveryId/exclude': {
      as: 'manager',
      body: { month: '2099-01', reason: 'sweep test' },
    },
    'GET /estates/settlements/:sid': { as: 'factory' },
    'PATCH /fertilizer/requests/:id/manager-decide': {
      as: 'manager',
      body: { decision: 'reject', reason: 'sweep' },
    },
    'PATCH /fertilizer/requests/:id/payment-method': {
      as: 'officer',
      body: { method: 'cash' },
    },
    'POST /fertilizer/requests/:id/payments': {
      as: 'officer',
      body: { amount: 100, paidOn: '2026-08-10', method: 'cash' },
    },
  },
  // F5: B's Administrator manages people and the calendar; B's Officer runs fertilizer stock
  // and requests (the default permissions)
  people: {
    'GET /employees/:id': { as: 'factory' },
    'GET /employees/:id/pay': { as: 'factory' },
    'GET /employees/:id/advances': { as: 'factory' },
    'GET /employees/:id/advance-limit': { as: 'officer' },
    'GET /employees/:id/collections': { as: 'factory' },
    'GET /employees/:id/fertilizer-deliveries': { as: 'factory' },
    'PUT /employees/:id': {
      as: 'factory',
      body: {
        name: 'Sweep Name',
        nic: '199912345678',
        dob: '1990-01-01',
        contact: '0770000001',
        address: 'Sweep',
        role: 'Machine Operator',
        department: 'Factory Floor',
        hireDate: '2024-01-01',
        employmentType: 'Permanent',
        bank: 'Sweep Bank',
        branch: 'Sweep',
        account: '123',
        hasLogin: false,
      },
    },
    'PATCH /employees/:id/deactivate': { as: 'factory' },
    'GET /performance/employees/:id': { as: 'factory' },
    'GET /performance/employees/:id/drill/:measure': { as: 'factory' },
    'POST /performance/employees/:id/notes': {
      as: 'factory',
      body: { note: 'sweep' },
    },
    'PATCH /admin/users/:id': { as: 'factory', body: { name: 'Sweep Name' } },
    'POST /admin/users/:id/deactivate': {
      as: 'factory',
      body: { reason: 'sweep' },
    },
    'POST /admin/users/:id/suspend': {
      as: 'factory',
      body: { reason: 'sweep' },
    },
    'POST /admin/users/:id/reactivate': { as: 'factory' },
    'POST /admin/users/:id/reset-password': { as: 'factory' },
    'POST /admin/users/:id/unlock': { as: 'factory' },
    'POST /admin/users/:id/link': { as: 'factory', body: { employeeId: 1 } },
    'DELETE /admin/users/:id/link': { as: 'factory' },
  },
  fertilizer: {
    'GET /fertilizer/batches/:id': { as: 'factory' },
    'PATCH /fertilizer/items/:id': {
      as: 'officer',
      body: { description: 'sweep' },
    },
    'POST /fertilizer/batches/:id/write-off': {
      as: 'officer',
      body: { reason: 'damaged', quantityKg: 1 },
    },
    'GET /fertilizer/requests/:id': { as: 'factory' },
    'PATCH /fertilizer/requests/:id/decide': {
      as: 'officer',
      body: { decision: 'reject', reason: 'sweep' },
    },
    'POST /fertilizer/requests/:id/ready': { as: 'officer' },
    'POST /fertilizer/requests/:id/move-to-live': { as: 'officer' },
    'PATCH /fertilizer/requests/:id/delivery-date': {
      as: 'officer',
      body: { date: '2099-03-02', reason: 'sweep' },
    },
    'POST /fertilizer/requests/:id/handover': {
      as: 'officer',
      body: { qtyKg: 1 },
    },
    'POST /fertilizer/requests/:id/check-in': {
      as: 'officer',
      body: { qtyKg: 1 },
    },
    'POST /fertilizer/requests/:id/retry': { as: 'officer', body: {} },
    'POST /fertilizer/requests/:id/release-shortfall': {
      as: 'officer',
      body: { reason: 'sweep' },
    },
    'POST /fertilizer/requests/:id/cancel': {
      as: 'officer',
      body: { reason: 'sweep' },
    },
  },
  holidays: {
    'PUT /holidays/:id': {
      as: 'factory',
      body: { date: '2099-02-02', name: 'Sweep', type: 'public' },
    },
    'DELETE /holidays/:id': { as: 'factory', body: { reason: 'sweep' } },
    'DELETE /holidays/declared/:group': {
      as: 'factory',
      body: { reason: 'sweep' },
    },
    'POST /holidays/requests/:id/approve': {
      as: 'factory',
      body: { reason: 'sweep' },
    },
    'POST /holidays/requests/:id/reject': {
      as: 'factory',
      body: { reason: 'sweep' },
    },
    'POST /holidays/rest-days/:employeeId': {
      as: 'factory',
      body: { weekday: 0, effectiveFrom: '2099-01-05' },
    },
  },
  // F6: an estate's detail tabs, one expense entry, one inbox item
  insight: {
    'GET /estates/:id/advance-context': { as: 'factory' },
    'GET /estates/:id/advance-limit': { as: 'officer' },
    'GET /estates/:id/lifetime': { as: 'factory' },
    'GET /estates/:id/timeline': { as: 'factory' },
    'GET /estates/:id/analytics': { as: 'factory' },
    'GET /estates/:id/deliveries': { as: 'factory' },
    'GET /estates/:id/payments': { as: 'factory' },
    'GET /estates/:id/advances': { as: 'factory' },
    'GET /estates/:id/fertilizer': { as: 'factory' },
    'GET /reports/expenses/:id': { as: 'factory' },
    'PATCH /reports/expenses/:id': {
      as: 'manager',
      body: { amount: 1, reason: 'sweep' },
    },
    'POST /notifications/:id/read': { as: 'factory' },
  },
  // F8a: each factory's own rates and categories; B's Administrator may change B's
  settings: {
    'POST /admin/grade-rates/:id/cancel': {
      as: 'factory',
      body: { reason: 'sweep' },
    },
    'POST /admin/transport-rates/:id/cancel': {
      as: 'factory',
      body: { reason: 'sweep' },
    },
    'POST /fertilizer/prices/:id/cancel': {
      as: 'factory',
      body: { reason: 'sweep' },
    },
    'PATCH /reports/expense-categories/:id': {
      as: 'factory',
      body: { name: 'Sweep category' },
    },
  },
};

/** Rows hashed with a filter: B's own inbox may change (read-all), A's rows may not. */
const GUARDED_QUERIES: Record<string, string> = {
  "notifications (all but factory B's)": `SELECT n FROM notifications n
     WHERE n.factory_id IS DISTINCT FROM (SELECT id FROM factories WHERE name = $1)`,
  // money (F4): B may write its own rows here (its payroll, its drafts); A's may not change
  ...Object.fromEntries(
    [
      'salary_advances',
      'estate_advances',
      'settlements',
      'payroll_runs',
      'pay_adjustments',
      'employees',
    ].map((t) => [
      `${t} (all but factory B's)`,
      `SELECT n FROM ${t} n
         WHERE n.factory_id IS DISTINCT FROM (SELECT id FROM factories WHERE name = $1)`,
    ]),
  ),
  // people and fertilizer (F5)
  ...Object.fromEntries(
    ['fertilizer_batches', 'stock_movements', 'factory_employees'].map((t) => [
      `${t} (all but factory B's)`,
      `SELECT n FROM ${t} n
         WHERE n.factory_id IS DISTINCT FROM (SELECT id FROM factories WHERE name = $1)`,
    ]),
  ),
  // insight (F6): B's own expense entries and audit rows may be written; A's may not change
  ...Object.fromEntries(
    ['expense_entries', 'audit_logs'].map((t) => [
      `${t} (all but factory B's)`,
      `SELECT n FROM ${t} n
         WHERE n.factory_id IS DISTINCT FROM (SELECT id FROM factories WHERE name = $1)`,
    ]),
  ),
  // settings (F8a): each factory's own copy; B may change B's, A's may not change
  ...Object.fromEntries(
    [
      'grade_rates',
      'transport_rates',
      'fertilizer_item_prices',
      'expense_categories',
      'holiday_types',
      'weekly_holiday_rules',
      'role_permissions',
      'factory_settings',
    ].map((t) => [
      `${t} (all but factory B's)`,
      `SELECT n FROM ${t} n
         WHERE n.factory_id IS DISTINCT FROM (SELECT id FROM factories WHERE name = $1)`,
    ]),
  ),
  // logins of every factory's staff and agents but B's
  'users (staff of all but factory B)': `SELECT n FROM users n
     WHERE n.id IN (SELECT fe.user_id FROM factory_employees fe
                     WHERE fe.factory_id IS DISTINCT FROM (SELECT id FROM factories WHERE name = $1))`,
};

/** No request in this test is throttled (it makes a few hundred in seconds). */
const noLimit: ThrottlerStorage = {
  increment: () =>
    Promise.resolve({
      totalHits: 1,
      timeToExpire: 60,
      isBlocked: false,
      timeToBlockExpire: 0,
    }),
};

/** Stands in for Cloudinary: nothing leaves the machine. Records what it was asked to store. */
const uploaded: { folder: string; mimetype: string }[] = [];
const fakeCloudinary = {
  uploadFile: (file: Express.Multer.File, folder: string) => {
    uploaded.push({ folder, mimetype: file.mimetype });
    return Promise.resolve({
      secure_url: 'https://files.example.test/image/authenticated/x',
      public_id: `${folder}/3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b`,
      format: file.mimetype === 'application/pdf' ? 'pdf' : 'png',
      resource_type: 'image',
    });
  },
  fileLink: () => ({ url: 'https://files.example.test/x', expiresAt: 'soon' }),
};

const sweep = loadRoutes().filter(
  (r) =>
    (r.decl?.kind === 'factory' || r.decl?.kind === 'agent') &&
    SCOPE_ENFORCED.has(r.decl.area!) &&
    !Object.hasOwn(NOT_SWEPT, r.route),
);

describe('cross-factory sweep: factory B never sees or changes factory A', () => {
  let app: INestApplication<App>;
  let db: Client;
  let factoryA: number;
  let tokens: Record<Caller, string>;
  let markersA: string[];
  let before: Record<string, string>;
  /** A's open collection request and an unread inbox item of one of A's staff (see beforeAll). */
  let requestA: number;
  let notificationA: number;
  /** One of A's approved estates (its number), for `POST /collections`. */
  let estateA: number;
  /** A's schedule override, and one route and agent of each factory (dispatch, F3). */
  let overrideA: number;
  let routeA: number;
  let agentA: number;
  let routeB: number;
  let agentB: number;
  /** A's bank payment file, a payment in it, one left out, and their month (see beforeAll). */
  let bankA: {
    fileId: number;
    leftOutId: number;
    addedId: number;
    addedSettlementId: string;
    settlementId: string;
    /** one of A's processed payslips */
    payslipId: string;
    month: string;
  };
  /** B's Manager, who by default may decide a cancel. */
  let managerToken: string;

  const tableHashes = async (): Promise<Record<string, string>> => {
    const out: Record<string, string> = {};
    for (const t of GUARDED_TABLES) {
      const r = await db.query<{ h: string | null }>(
        `SELECT md5(string_agg(t::text, '|' ORDER BY t::text)) AS h FROM ${t} t`,
      );
      out[t] = r.rows[0].h ?? 'empty';
    }
    for (const [label, sql] of Object.entries(GUARDED_QUERIES)) {
      const r = await db.query<{ h: string | null }>(
        `SELECT md5(string_agg(q.n::text, '|' ORDER BY q.n::text)) AS h FROM (${sql}) q`,
        [SECOND_FACTORY_NAME],
      );
      out[label] = r.rows[0].h ?? 'empty';
    }
    return out;
  };

  /**
   * The seed gives factory A no collection request and no inbox item, so the test adds one of
   * each (once; reruns reuse them). Local throwaway database only: the guards above ran first.
   */
  const ensureRowsOfA = async () => {
    const existing = await db.query<{ id: number }>(
      `SELECT id FROM tea_collection_requests WHERE factory_id = $1 AND notes = $2`,
      [factoryA, SWEEP_TAG],
    );
    if (existing.rows[0]) {
      requestA = existing.rows[0].id;
    } else {
      const r = await db.query<{ id: number }>(
        `INSERT INTO tea_collection_requests
           (estate_id, requested_by_user_id, factory_id, status, tea_weight_kg, notes)
         SELECT m.estate_id, fe.user_id, $1, 'open', 12.5, $2
           FROM estate_factory_memberships m
           JOIN factory_employees fe ON fe.factory_id = $1
          WHERE m.factory_id = $1 AND m.status = 'approved'
          ORDER BY m.estate_id, fe.user_id LIMIT 1
         RETURNING id`,
        [factoryA, SWEEP_TAG],
      );
      requestA = r.rows[0].id;
    }
    const n = await db.query<{ id: number }>(
      `SELECT id FROM notifications WHERE factory_id = $1 AND title = $2`,
      [factoryA, SWEEP_TAG],
    );
    if (n.rows[0]) {
      notificationA = n.rows[0].id;
    } else {
      const r = await db.query<{ id: number }>(
        `INSERT INTO notifications (user_id, type, title, body, is_read, factory_id)
         SELECT fe.user_id, 'advance_decided', $2, 'cross-factory sweep', false, $1
           FROM factory_employees fe WHERE fe.factory_id = $1
          ORDER BY fe.user_id LIMIT 1
         RETURNING id`,
        [factoryA, SWEEP_TAG],
      );
      notificationA = r.rows[0].id;
    }
    // a pending grade correction on one of A's deliveries (the seed has none)
    const c = await db.query<{ id: number }>(
      `SELECT id FROM grade_correction_requests WHERE factory_id = $1 AND reason = $2`,
      [factoryA, SWEEP_TAG],
    );
    if (!c.rows[0]) {
      await db.query(
        `INSERT INTO grade_correction_requests
           (delivery_id, lines, reason, status, requested_by, factory_id)
         SELECT r.id, '[{"grade":"Super","weightKg":1}]', $2, 'pending', 'sweep', $1
           FROM tea_collection_records r
          WHERE r.factory_id = $1 AND r.status = 'confirmed'
            AND NOT EXISTS (SELECT 1 FROM grade_correction_requests g
                             WHERE g.delivery_id = r.id AND g.status = 'pending')
          ORDER BY r.id LIMIT 1`,
        [factoryA, SWEEP_TAG],
      );
    }
    estateA = (
      await db.query<{ id: number }>(
        `SELECT estate_id AS id FROM estate_factory_memberships
          WHERE factory_id = $1 AND status = 'approved' ORDER BY estate_id LIMIT 1`,
        [factoryA],
      )
    ).rows[0].id;
    // a declined cover and a schedule override on one of A's routes (the seed has neither)
    const firstOf = async (sql: string, params: unknown[]) =>
      (await db.query<{ id: number }>(sql, params)).rows[0]?.id;
    routeA = (await firstOf(
      `SELECT id FROM routes WHERE factory_id = $1 ORDER BY id LIMIT 1`,
      [factoryA],
    ))!;
    agentA = (await firstOf(
      `SELECT id FROM collection_agents WHERE factory_id = $1 ORDER BY id LIMIT 1`,
      [factoryA],
    ))!;
    const cover = await firstOf(
      `SELECT id FROM route_assignments WHERE factory_id = $1 AND reason = $2`,
      [factoryA, SWEEP_TAG],
    );
    if (cover === undefined) {
      await db.query(
        `INSERT INTO route_assignments
           (route_id, agent_id, type, status, valid_from, valid_to, created_by, reason, factory_id)
         VALUES ($1, $2, 'COVER', 'DECLINED', '2026-01-05', '2026-01-05', 'sweep', $3, $4)`,
        [routeA, agentA, SWEEP_TAG, factoryA],
      );
    }
    overrideA =
      (await firstOf(
        `SELECT id FROM route_schedule_overrides WHERE route_id = $1 AND reason = $2`,
        [routeA, SWEEP_TAG],
      )) ??
      (
        await db.query<{ id: number }>(
          `INSERT INTO route_schedule_overrides (route_id, date, kind, reason, created_by)
           VALUES ($1, '2099-01-05', 'ADD', $2, 'sweep') RETURNING id`,
          [routeA, SWEEP_TAG],
        )
      ).rows[0].id;
    // money (F4): a pending reschedule on one of A's salary and estate advances, and a pending
    // pay change of A's (the seed has none of these)
    for (const [table, parent] of [
      ['advance_reschedules', 'salary_advances'],
      ['estate_advance_reschedules', 'estate_advances'],
    ] as const) {
      const has = await firstOf(
        `SELECT x.id FROM ${table} x JOIN ${parent} a ON a.id = x.advance_id
          WHERE a.factory_id = $1 AND x.note = $2`,
        [factoryA, SWEEP_TAG],
      );
      if (has === undefined) {
        await db.query(
          `INSERT INTO ${table} (advance_id, installment_amount, start_period, note, status)
           SELECT id, 1000, 'January 2099', $2, 'Pending' FROM ${parent}
            WHERE factory_id = $1 ORDER BY id LIMIT 1`,
          [factoryA, SWEEP_TAG],
        );
      }
    }
    // holidays (F5): a declared closure and a pending holiday request of A's (the seed has
    // neither), far in the future so nothing about them is "past"
    const closure = await firstOf(
      `SELECT id FROM holidays WHERE factory_id = $1 AND reason = $2`,
      [factoryA, SWEEP_TAG],
    );
    if (closure === undefined) {
      await db.query(
        `INSERT INTO holidays
           (date, name, type, paid, work_allowed, applies_to, collection_stops,
            declare_group, reason, created_by, created_by_user_id, factory_id)
         SELECT '2099-02-02', 'Sweep closure', 'closure', false, false, 'all', false,
                '5eeb0000-0000-4000-8000-00000000a001', $2, 'sweep', fe.user_id, $1
           FROM factory_employees fe WHERE fe.factory_id = $1
          ORDER BY fe.user_id LIMIT 1`,
        [factoryA, SWEEP_TAG],
      );
    }
    const holidayRequest = await firstOf(
      `SELECT id FROM holiday_requests WHERE factory_id = $1 AND requested_by = $2`,
      [factoryA, SWEEP_TAG],
    );
    if (holidayRequest === undefined) {
      await db.query(
        `INSERT INTO holiday_requests
           (kind, status, payload, date_from, date_to, requested_by, requested_by_user_id,
            factory_id)
         SELECT 'closure', 'pending', '{"name":"Sweep closure request"}', '2099-02-03',
                '2099-02-03', $2, fe.user_id, $1
           FROM factory_employees fe WHERE fe.factory_id = $1
          ORDER BY fe.user_id LIMIT 1`,
        [factoryA, SWEEP_TAG],
      );
    }
    // insight (F6): an audit row of A's on one of its estates (the seed's rows have no factory)
    const auditA = await firstOf(
      `SELECT id FROM audit_logs WHERE factory_id = $1 AND reason = $2`,
      [factoryA, SWEEP_TAG],
    );
    if (auditA === undefined) {
      await db.query(
        `INSERT INTO audit_logs
           (id, user_id, user_name, role, action, module, record, record_href, reason, factory_id)
         SELECT 'AUD-SWEEP-A', fe.user_id, 'Sweep', 'Administrator', 'Sweep audit row',
                'Estate Owner', 'EST-' || lpad($3::text, 4, '0'),
                '/estates/EST-' || lpad($3::text, 4, '0'), $2, $1
           FROM factory_employees fe WHERE fe.factory_id = $1
          ORDER BY fe.user_id LIMIT 1`,
        [factoryA, SWEEP_TAG, estateA],
      );
    }
    const change = await firstOf(
      `SELECT id FROM pay_adjustments WHERE factory_id = $1 AND reason = $2`,
      [factoryA, SWEEP_TAG],
    );
    if (change === undefined) {
      await db.query(
        `INSERT INTO pay_adjustments
           (status, scope, direction, kind, amount, effective_date, reason,
            total_monthly_change, requested_by, factory_id)
         VALUES ('pending', 'all', 'increase', 'percent', 1, '2099-01-01', $2, 0, 'sweep', $1)`,
        [factoryA, SWEEP_TAG],
      );
    }
    // F8a: a transport version of A's to aim at (a fresh database has none: cancelled, never
    // applied, so it prices nothing)
    await db.query(
      `INSERT INTO transport_rates
         (factory_id, effective_date, basis, rate, reason, set_by,
          cancelled_at, cancelled_by, cancel_reason, never_applied)
       SELECT $1, DATE '2099-01-01', 'per_kg', 1, $2, 'sweep', now(), 'sweep', $2, true
        WHERE NOT EXISTS (SELECT 1 FROM transport_rates WHERE factory_id = $1)`,
      [factoryA, SWEEP_TAG],
    );
    // F8a: B's own leaf price and role pay rate, so B's runs below aren't refused for lack of
    // them (a new factory starts with none). Never A's rates.
    await db.query(
      `INSERT INTO grade_rates (id, factory_id, super_rate, normal_rate, effective_date, set_by, reason)
       SELECT 'GR-2000-' || lpad((coalesce(max(substring(g.id from '-([0-9]+)$')::int), 0) + 1)::text, 4, '0'),
              f.id, 170, 90, DATE '2000-01-01', 'sweep', $2
         FROM grade_rates g, factories f
        WHERE f.name = $1
          AND NOT EXISTS (SELECT 1 FROM grade_rates x WHERE x.factory_id = f.id)
        GROUP BY f.id`,
      [SECOND_FACTORY_NAME, SWEEP_TAG],
    );
    await db.query(
      `INSERT INTO pay_rates (factory_id, scope, role, effective_date, day_rate, day_ot_rate,
                              night_rate, night_ot_rate, reason, set_by, source)
       SELECT f.id, 'role', 'Tea Collecting Agent', DATE '2000-01-01', 1500, 200, 1500, 200, $2, 'sweep', 'migration'
         FROM factories f
        WHERE f.name = $1
          AND NOT EXISTS (SELECT 1 FROM pay_rates p WHERE p.factory_id = f.id AND p.scope = 'role')`,
      [SECOND_FACTORY_NAME, SWEEP_TAG],
    );
    bankA = await ensureBankFileOfA();
  };

  /** Three of A's processed settlements of one month: in a bank file, left out, added by hand. */
  const ensureBankFileOfA = async (): Promise<typeof bankA> => {
    const s = await db.query<{ id: string; month: string }>(
      `SELECT id, to_char(to_date(period, 'FMMonth YYYY'), 'YYYY-MM') AS month
         FROM settlements
        WHERE factory_id = $1 AND status = 'processed' AND period = (
          SELECT period FROM settlements WHERE factory_id = $1 AND status = 'processed'
           GROUP BY period HAVING count(*) > 2 ORDER BY period LIMIT 1)
        ORDER BY id LIMIT 3`,
      [factoryA],
    );
    const [inFile, leftOut, added] = s.rows;
    const staffA = `(SELECT min(user_id) FROM factory_employees WHERE factory_id = $1)`;
    await db.query(
      `INSERT INTO bank_file_settings (factory_id, start_month, set_by_user_id, set_by)
       VALUES ($1, $2, ${staffA}, $3) ON CONFLICT (factory_id) DO NOTHING`,
      [factoryA, inFile.month, SWEEP_TAG],
    );
    const line = await db.query<{ file_id: number }>(
      `SELECT file_id FROM bank_payment_file_lines
        WHERE settlement_id = $1 AND file_status <> 'cancelled'`,
      [inFile.id],
    );
    let fileId = line.rows[0]?.file_id;
    if (!fileId) {
      const f = await db.query<{ id: number }>(
        `INSERT INTO bank_payment_files
           (factory_id, payee_type, month, payment_count, total_amount, left_out,
            created_by_user_id, created_by)
         VALUES ($1, 'owners', $2, 1, 100, '[]', ${staffA}, $3) RETURNING id`,
        [factoryA, inFile.month, SWEEP_TAG],
      );
      fileId = f.rows[0].id;
      await db.query(
        `INSERT INTO bank_payment_file_lines
           (file_id, factory_id, settlement_id, position, payee_name, description, bank_name,
            bank_branch, account_number, amount, reference)
         SELECT $2, $1, s.id, 1, 'Sweep Payee', s.estate_name, 'Example Bank', 'Example Branch',
                '000900090009', 100, s.id
           FROM settlements s WHERE s.id = $3`,
        [factoryA, fileId, inFile.id],
      );
    }
    const choose = async (
      id: string,
      choice: 'left_out' | 'added',
      reason: string | null,
    ) =>
      (
        await db.query<{ id: number }>(
          `INSERT INTO bank_payment_choices
             (factory_id, settlement_id, choice, reason, note, made_by_user_id, made_by)
           VALUES ($1, $2, $4, $5, $3, ${staffA}, $3)
           ON CONFLICT (settlement_id) WHERE undone_at IS NULL
             DO UPDATE SET note = EXCLUDED.note RETURNING id`,
          [factoryA, id, SWEEP_TAG, choice, reason],
        )
      ).rows[0].id;
    return {
      fileId,
      leftOutId: await choose(leftOut.id, 'left_out', 'on_hold'),
      addedId: await choose(added.id, 'added', null),
      addedSettlementId: added.id,
      settlementId: leftOut.id,
      payslipId: (
        await db.query<{ id: string }>(
          `SELECT id FROM payroll_runs
            WHERE factory_id = $1 AND status = 'Processed' ORDER BY id LIMIT 1`,
          [factoryA],
        )
      ).rows[0].id,
      month: inFile.month,
    };
  };

  beforeAll(async () => {
    // never the hosted database: the URL must be set, local, and the server too
    assertLocalDatabaseUrl(process.env.DATABASE_URL);
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    await assertLocalServer(db);

    const f = await db.query<{ id: number; name: string }>(
      `SELECT id, name FROM factories ORDER BY id`,
    );
    const b = f.rows.find((x) => x.name === SECOND_FACTORY_NAME);
    if (!b) throw new Error('Run `npm run seed:second-factory` first.');
    factoryA = f.rows.find((x) => x.id !== b.id)!.id;
    const ofB = async (table: string) =>
      (
        await db.query<{ id: number }>(
          `SELECT id FROM ${table} WHERE factory_id = $1 ORDER BY id LIMIT 1`,
          [b.id],
        )
      ).rows[0].id;
    routeB = await ofB('routes');
    agentB = await ofB('collection_agents');

    // A's names and ids, as they'd appear as JSON values in an answer (not route codes: short
    // codes like "R2" are suggested to every factory)
    const names = await db.query<{ v: string }>(
      `SELECT name AS v FROM routes WHERE factory_id = $1
       UNION SELECT e.name FROM estates e JOIN estate_factory_memberships m ON m.estate_id = e.id
              WHERE m.factory_id = $1
       UNION SELECT 'EST-' || lpad(m.estate_id::text, 4, '0') FROM estate_factory_memberships m
              WHERE m.factory_id = $1
       UNION SELECT name FROM factories WHERE id = $1
       UNION SELECT 'C-' || id FROM complaints WHERE factory_id = $1`,
      [factoryA],
    );
    markersA = names.rows.map((r) => JSON.stringify(r.v));
    expect(markersA.length).toBeGreaterThan(3);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage)
      .useValue(noLimit)
      .overrideProvider(CloudinaryService)
      .useValue(fakeCloudinary)
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
    await app.init();
    // no scheduled job may touch the database while the sweep runs
    const jobs = app.get(SchedulerRegistry);
    jobs.getCronJobs().forEach((job) => void job.stop());
    jobs.getIntervals().forEach((name) => jobs.deleteInterval(name));
    jobs.getTimeouts().forEach((name) => jobs.deleteTimeout(name));

    const password = readDevPassword();
    const signIn = async (path: string, phone: string) =>
      (
        (
          await request(app.getHttpServer())
            .post(path)
            .send({ phone, password })
            .expect(201)
        ).body as { accessToken: string }
      ).accessToken;
    tokens = {
      factory: await signIn('/auth/login', SECOND_FACTORY_USERS.admin.phone),
      officer: await signIn('/auth/login', SECOND_FACTORY_USERS.officer.phone),
      manager: await signIn('/auth/login', SECOND_FACTORY_USERS.manager.phone),
      agent: await signIn(
        '/auth/agent/login',
        SECOND_FACTORY_USERS.agent.phone,
      ),
    };

    const manager = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ phone: SECOND_FACTORY_USERS.manager.phone, password })
      .expect(201);
    managerToken = (manager.body as { accessToken: string }).accessToken;

    await ensureRowsOfA();
    before = await tableHashes();
  });

  afterAll(async () => {
    await app?.close();
    await db?.end();
  });

  it('covers every switched-on area', () => {
    const areas = new Set(sweep.map((r) => r.decl!.area));
    expect([...SCOPE_ENFORCED].filter((a) => !areas.has(a))).toEqual([]);
    expect(sweep.length).toBeGreaterThan(20);
  });

  /** The route's path with A's ids filled in; undefined if A has no such row. */
  const urlFor = async (r: RouteInfo): Promise<string> => {
    let url = r.path;
    for (const p of paramsOf(r.path)) {
      const rule = ruleFor(r.path, p);
      if (!rule) throw new Error(`No fixture for ${r.route} :${p}`);
      const value =
        'value' in rule
          ? rule.value
          : await lookupId(
              async (sql, params) =>
                (await db.query<{ id: string }>(sql, params)).rows,
              rule.lookup,
              factoryA,
            );
      if (value === undefined) {
        throw new Error(
          `Factory A has no row for ${r.route} :${p}; the seed must provide one.`,
        );
      }
      url = url.replace(`:${p}`, encodeURIComponent(value));
    }
    return url;
  };

  /** The strict-404 setup for this route, if its area has one. */
  const strictFor = (r: RouteInfo) => {
    const area = STRICT_404[r.decl!.area!];
    if (!area || PARAM_NOT_A_RECORD.has(r.route)) return undefined;
    const rule = area[r.route];
    // every route of the area that takes an id needs one; lists are checked by their content
    if (!rule && paramsOf(r.path).length > 0) {
      throw new Error(`STRICT_404 has no entry for ${r.route}`);
    }
    return rule;
  };

  const call = (r: RouteInfo, url: string) => {
    const agent = request(app.getHttpServer());
    const m = r.method.toLowerCase() as
      | 'get'
      | 'post'
      | 'put'
      | 'patch'
      | 'delete';
    const strict = strictFor(r);
    const caller: Caller = strict?.as ?? (r.decl!.kind as 'factory' | 'agent');
    return agent[m](url)
      .set('Authorization', `Bearer ${tokens[caller]}`)
      .send(m === 'get' ? undefined : (strict?.body ?? {}));
  };

  /** 400/403/404, or a 2xx with nothing in it (what a missing id gets). */
  const refused = (status: number, body: unknown) =>
    [400, 403, 404].includes(status) ||
    (status >= 200 &&
      status < 300 &&
      (body === null ||
        body === '' ||
        (Array.isArray(body) && body.length === 0) ||
        (typeof body === 'object' && Object.keys(body).length === 0)));

  const leaked = (body: unknown) => {
    const text = JSON.stringify(body ?? null);
    return markersA.filter((m) => text.includes(m));
  };

  it.each(
    sweep
      .filter((r) => paramsOf(r.path).length > 0)
      .map((r) => [r.route, r] as const),
  )("%s with factory A's id is refused", async (_name, r) => {
    const res = await call(r, await urlFor(r));
    if (PARAM_NOT_A_RECORD.has(r.route)) {
      expect(res.status).toBeLessThan(500);
      expect(leaked(res.body)).toEqual([]);
      return;
    }
    if (strictFor(r)) {
      expect({ status: res.status, leaked: leaked(res.body) }).toEqual({
        status: 404,
        leaked: [],
      });
      return;
    }
    expect({
      status: res.status,
      refused: refused(res.status, res.body),
      leaked: leaked(res.body),
    }).toMatchObject({ refused: true, leaked: [] });
  });

  it('STRICT_404 names only routes that exist', () => {
    const routes = new Set(sweep.map((r) => r.route));
    const named = Object.values(STRICT_404).flatMap((m) => Object.keys(m!));
    expect(named.filter((n) => !routes.has(n))).toEqual([]);
  });

  it('NOT_SWEPT and PARAM_NOT_A_RECORD name only routes that exist', () => {
    const all = new Set(loadRoutes().map((r) => r.route));
    expect(
      [...Object.keys(NOT_SWEPT), ...PARAM_NOT_A_RECORD].filter(
        (n) => !all.has(n),
      ),
    ).toEqual([]);
  });

  describe('collections (F2)', () => {
    it("POST /collections for factory A's estate answers 404 and creates nothing", async () => {
      const res = await request(app.getHttpServer())
        .post('/collections')
        .set('Authorization', `Bearer ${tokens.officer}`)
        .send({
          estateId: estateA,
          reportedWeight: 50,
          date: '2026-08-10',
          reason: 'cross-factory sweep',
        });
      expect({ status: res.status, leaked: leaked(res.body) }).toEqual({
        status: 404,
        leaked: [],
      });
    });

    it("GET /collections lists only factory B's records", async () => {
      const res = await request(app.getHttpServer())
        .get('/collections')
        .set('Authorization', `Bearer ${tokens.factory}`)
        .expect(200);
      const ofA = await db.query<{ id: string }>(
        `SELECT id FROM tea_collection_records WHERE factory_id = $1`,
        [factoryA],
      );
      const listed = new Set(
        (res.body as Array<{ id: string }>).map((r) => r.id),
      );
      expect(ofA.rows.length).toBeGreaterThan(0);
      expect(ofA.rows.filter((r) => listed.has(r.id))).toEqual([]);
    });
  });

  it.each(
    sweep
      .filter((r) => r.method === 'GET' && paramsOf(r.path).length === 0)
      .map((r) => [r.route, r] as const),
  )('%s lists nothing of factory A', async (_name, r) => {
    const res = await call(r, r.path);
    expect(res.status).toBeLessThan(500);
    expect(leaked(res.body)).toEqual([]);
  });

  /** Every `id` value anywhere in an answer. */
  const idsIn = (body: unknown): unknown[] => {
    const out: unknown[] = [];
    const walk = (v: unknown) => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') {
        for (const [k, x] of Object.entries(v)) {
          if (k === 'id' || k === 'requestId') out.push(x);
          walk(x);
        }
      }
    };
    walk(body);
    return out;
  };

  const as = (kind: 'factory' | 'agent', method: 'get' | 'post', url: string) =>
    request(app.getHttpServer())
      [method](url)
      .set('Authorization', `Bearer ${tokens[kind]}`)
      .send(method === 'get' ? undefined : {});

  const send = (
    kind: Caller,
    method: 'post' | 'delete',
    url: string,
    body: object = {},
  ) =>
    request(app.getHttpServer())
      [method](url)
      .set('Authorization', `Bearer ${tokens[kind]}`)
      .send(body);

  /** Dispatch (F3): what the id sweep above can't reach (ids in a body, two ids from two
   *  factories, lists that must leave out A's rows). */
  describe('dispatch (F3)', () => {
    it("POST /dispatch/cover-requests with factory A's route or agent answers 404", async () => {
      const aRoute = await send('factory', 'post', '/dispatch/cover-requests', {
        routeId: routeA,
        agentId: agentB,
      });
      const aAgent = await send('factory', 'post', '/dispatch/cover-requests', {
        routeId: routeB,
        agentId: agentA,
      });
      expect([aRoute.status, aAgent.status]).toEqual([404, 404]);
      expect(leaked([aRoute.body, aAgent.body])).toEqual([]);
    });

    it("POST /dispatch/routes/:id/reassign of B's route to factory A's agent answers 404", async () => {
      for (const scope of ['today', 'permanent']) {
        const res = await send(
          'factory',
          'post',
          `/dispatch/routes/${routeB}/reassign`,
          { agentId: agentA, scope },
        );
        expect({ scope, status: res.status }).toEqual({ scope, status: 404 });
      }
    });

    it("DELETE of factory A's schedule override through B's route answers 404", async () => {
      const res = await send(
        'factory',
        'delete',
        `/dispatch/routes/${routeB}/schedule/overrides/${overrideA}`,
      );
      expect(res.status).toBe(404);
    });

    it("GET /dispatch/board shows only factory B's routes and agents", async () => {
      const res = await as('factory', 'get', '/dispatch/board');
      expect(res.status).toBe(200);
      const board = res.body as {
        routes: Array<{ routeId: number }>;
        agents: Array<{ agentId: number }>;
      };
      const ofA = async (table: string) =>
        (
          await db.query<{ id: number }>(
            `SELECT id FROM ${table} WHERE factory_id = $1`,
            [factoryA],
          )
        ).rows.map((r) => r.id);
      const [routesOfA, agentsOfA] = [
        await ofA('routes'),
        await ofA('collection_agents'),
      ];
      expect(board.routes.map((r) => r.routeId)).toContain(routeB);
      expect(board.routes.filter((r) => routesOfA.includes(r.routeId))).toEqual(
        [],
      );
      expect(board.agents.filter((a) => agentsOfA.includes(a.agentId))).toEqual(
        [],
      );
    });

    it('GET /dispatch/me/collection-requests lists nothing of factory A', async () => {
      const res = await as('agent', 'get', '/dispatch/me/collection-requests');
      expect(res.status).toBeLessThan(500);
      expect(idsIn(res.body)).not.toContain(requestA);
      expect(leaked(res.body)).toEqual([]);
    });
  });

  /** Routes from #159 (portal inbox). Their area (insight) isn't switched on yet, so they're
   *  checked here one by one. */
  describe('money (F4)', () => {
    const as = (who: Caller) => `Bearer ${tokens[who]}`;
    const idOfA = async (sql: string) =>
      (await db.query<{ id: string }>(sql, [factoryA])).rows[0].id;
    /** A's employees, as the API formats them. */
    const employeesOfA = async () =>
      (
        await db.query<{ id: string }>(
          `SELECT 'EMP-' || lpad(id::text, 4, '0') AS id FROM employees WHERE factory_id = $1`,
          [factoryA],
        )
      ).rows.map((r) => r.id);

    it("POST /estates/advances to factory A's estate answers 404 and issues nothing", async () => {
      const estate = await idOfA(
        `SELECT 'EST-' || lpad(estate_id::text, 4, '0') AS id FROM estate_factory_memberships
          WHERE factory_id = $1 AND status = 'approved' ORDER BY estate_id LIMIT 1`,
      );
      const res = await request(app.getHttpServer())
        .post('/estates/advances')
        .set('Authorization', as('officer'))
        .send({ estateId: estate, amount: 1000, reason: 'sweep' });
      expect({ status: res.status, leaked: leaked(res.body) }).toEqual({
        status: 404,
        leaked: [],
      });
    });

    it("POST /employees/advances for factory A's employee answers 404 and requests nothing", async () => {
      const [employee] = await employeesOfA();
      const res = await request(app.getHttpServer())
        .post('/employees/advances')
        .set('Authorization', as('officer'))
        .send({ employeeId: employee, amount: 1000, reason: 'sweep' });
      expect(res.status).toBe(404);
    });

    it("payroll Generate and Process by factory B never include factory A's employees", async () => {
      const ofA = new Set(await employeesOfA());
      const gen = await request(app.getHttpServer())
        .post('/employees/payroll/generate')
        .set('Authorization', as('officer'))
        .send({ period: 'January 2099' });
      expect(gen.status).toBe(201);
      const rows = gen.body as { employeeId: string }[];
      expect(rows.filter((r) => ofA.has(r.employeeId))).toEqual([]);
      const proc = await request(app.getHttpServer())
        .post('/employees/payroll/process')
        .set('Authorization', as('factory'))
        .send({ period: 'August 2026' });
      // A's August rows are Pending in the seed: B finds none of its own to process
      expect(proc.status).toBe(409);
    });

    it("settlements Prepare and Process by factory B never touch factory A's drafts", async () => {
      const month = '2026-08';
      const prep = await request(app.getHttpServer())
        .post('/estates/settlements/prepare')
        .set('Authorization', as('officer'))
        .send({ month });
      expect(prep.status).toBe(201);
      expect(leaked(prep.body)).toEqual([]);
      const proc = await request(app.getHttpServer())
        .post('/estates/settlements/process')
        .set('Authorization', as('factory'))
        .send({ month });
      expect(proc.status).toBe(409);
      expect(leaked(proc.body)).toEqual([]);
    });

    it("a pay change by factory B can't include factory A's employees", async () => {
      const res = await request(app.getHttpServer())
        .post('/employees/pay-adjustments/preview')
        .set('Authorization', as('manager'))
        .send({
          scope: 'employees',
          employeeIds: await employeesOfA(),
          direction: 'increase',
          kind: 'percent',
          amount: 5,
          rounding: 0,
          effectiveDate: '2099-01-01',
        });
      expect(res.status).toBe(201);
      expect((res.body as { lines: unknown[] }).lines).toEqual([]);
    });
  });

  describe('routes added by #159', () => {
    it('GET /notifications lists nothing of factory A', async () => {
      const res = await as('factory', 'get', '/notifications');
      expect(res.status).toBe(200);
      expect(idsIn(res.body)).not.toContain(notificationA);
    });

    it("GET /notifications/unread-count counts only factory B's own items", async () => {
      const res = await as('factory', 'get', '/notifications/unread-count');
      expect(res.status).toBe(200);
      const mine = await db.query<{ n: string }>(
        `SELECT count(*) AS n FROM notifications n
           JOIN users u ON u.id = n.user_id
          WHERE u.phone = $1 AND n.factory_id = (SELECT id FROM factories WHERE name = $2)
            AND n.type = ANY($3) AND n.is_read IS NOT TRUE`,
        [
          SECOND_FACTORY_USERS.admin.phone,
          SECOND_FACTORY_NAME,
          [...PORTAL_INBOX_TYPES],
        ],
      );
      expect((res.body as { unread: number }).unread).toBe(
        Number(mine.rows[0].n),
      );
    });

    it("POST /notifications/:id/read with factory A's item is refused", async () => {
      const res = await as(
        'factory',
        'post',
        `/notifications/${notificationA}/read`,
      );
      expect({
        status: res.status,
        refused: refused(res.status, res.body),
      }).toMatchObject({
        refused: true,
      });
    });

    it("POST /notifications/read-all leaves factory A's item unread", async () => {
      const res = await as('factory', 'post', '/notifications/read-all');
      expect(res.status).toBeLessThan(300);
      const a = await db.query<{ is_read: boolean | null }>(
        `SELECT is_read FROM notifications WHERE id = $1`,
        [notificationA],
      );
      expect(a.rows[0].is_read).not.toBe(true);
    });
  });

  /** Routes from #185 (Profile). They are `self` routes: the user is the token's subject. A
   *  body naming factory A's user must not reach A's row. */
  describe('routes added by #185', () => {
    /** Factory A's first staff login: its id and stored email. */
    const staffOfA = async () =>
      (
        await db.query<{ id: number; email: string | null }>(
          `SELECT u.id, u.email FROM users u
             JOIN factory_employees fe ON fe.user_id = u.id
            WHERE fe.factory_id = $1
            ORDER BY u.id LIMIT 1`,
          [factoryA],
        )
      ).rows[0];

    const patchMe = (body: Record<string, unknown>) =>
      request(app.getHttpServer())
        .patch('/auth/me')
        .set('Authorization', `Bearer ${tokens.factory}`)
        .send(body);

    it("PATCH /auth/me with factory A's user id changes only the caller's own email", async () => {
      const a = await staffOfA();
      const mine = await request(app.getHttpServer())
        .get('/auth/me')
        .set('Authorization', `Bearer ${tokens.factory}`)
        .expect(200);
      const ownBefore = (mine.body as { email?: string | null }).email ?? null;
      const email = `sweep-${Date.now()}@example.test`;

      const res = await patchMe({ email, userId: a.id, id: a.id, sub: a.id });
      try {
        expect(res.status).toBe(200);
        const body = res.body as { id?: unknown; email?: unknown };
        expect(body.email).toBe(email);
        expect(body.id).not.toBe(a.id);
        expect(leaked(res.body)).toEqual([]);
        expect(await staffOfA()).toEqual(a);
      } finally {
        // put B's own email back, so a rerun starts the same
        await patchMe({ email: ownBefore });
      }
    });

    it('GET /auth/me shows nothing of factory A', async () => {
      const a = await staffOfA();
      const res = await request(app.getHttpServer())
        .get('/auth/me')
        .set('Authorization', `Bearer ${tokens.factory}`)
        .expect(200);
      expect(leaked(res.body)).toEqual([]);
      expect((res.body as { id?: unknown }).id).not.toBe(a.id);
      if (a.email) expect(JSON.stringify(res.body)).not.toContain(a.email);
    });
  });

  /** Valid requests with factory A's ids, so nothing but the factory check can refuse them. */
  describe("bank payment files: factory B can't reach factory A's", () => {
    const send = (
      method: 'get' | 'post',
      url: string,
      body?: object,
      token = tokens.factory,
    ) =>
      request(app.getHttpServer())
        [method](url)
        .set('Authorization', `Bearer ${token}`)
        .send(body);

    it('GET /bank-files lists none of them', async () => {
      const res = await send('get', '/bank-files').expect(200);
      expect(idsIn(res.body)).not.toContain(bankA.fileId);
    });

    it('404s for the file, its download and every cancel step', async () => {
      const file = `/bank-files/${bankA.fileId}`;
      const reason = { reason: 'cross-factory sweep' };
      const answers = [
        await send('get', file),
        await send('post', `${file}/download`, { format: 'csv' }),
        await send('post', `${file}/download`, { format: 'xlsx' }),
        await send('post', `${file}/cancel-request`, reason),
        await send('get', file, undefined, managerToken),
        await send('post', `${file}/cancel-confirm`, {}, managerToken),
        await send('post', `${file}/cancel-refuse`, reason, managerToken),
      ];
      expect(answers.map((a) => a.status)).toEqual(answers.map(() => 404));
      for (const a of answers) {
        expect(a.text).not.toMatch(/Sweep Payee|000900090009|0009/);
      }
    });

    it("404s for leaving out or putting back A's payment", async () => {
      await send('post', '/bank-files/left-out', {
        type: 'owners',
        id: bankA.settlementId,
        reason: 'on_hold',
      }).expect(404);
      await send(
        'post',
        `/bank-files/left-out/${bankA.leftOutId}/put-back`,
      ).expect(404);
    });

    it("404s for adding A's payment by hand or undoing it", async () => {
      await send('post', '/bank-files/added', {
        type: 'owners',
        id: bankA.addedSettlementId,
        reason: 'Checked: not paid yet',
      }).expect(404);
      await send('post', `/bank-files/added/${bankA.addedId}/undo`).expect(404);
    });

    it("404s for leaving out or adding A's payslip", async () => {
      await send('post', '/bank-files/left-out', {
        type: 'staff',
        id: bankA.payslipId,
        reason: 'on_hold',
      }).expect(404);
      await send('post', '/bank-files/added', {
        type: 'staff',
        id: bankA.payslipId,
        reason: 'Checked: not paid yet',
      }).expect(404);
    });

    it("B sees only its own start month, and never A's payments", async () => {
      const theirs = await db.query<{ start_month: string }>(
        `SELECT start_month FROM bank_file_settings
          WHERE factory_id = (SELECT id FROM factories WHERE name = $1)`,
        [SECOND_FACTORY_NAME],
      );
      const settings = await send('get', '/bank-files/settings').expect(200);
      expect((settings.body as { startMonth: string | null }).startMonth).toBe(
        theirs.rows[0]?.start_month ?? null,
      );

      // with a start month of its own, B's preview of A's month is empty
      await db.query(
        `INSERT INTO bank_file_settings (factory_id, start_month, set_by_user_id, set_by)
         SELECT f.id, '2019-01', min(fe.user_id), $2 FROM factories f
           JOIN factory_employees fe ON fe.factory_id = f.id WHERE f.name = $1 GROUP BY f.id
         ON CONFLICT (factory_id) DO UPDATE SET start_month = EXCLUDED.start_month`,
        [SECOND_FACTORY_NAME, SWEEP_TAG],
      );
      try {
        const res = await send(
          'get',
          `/bank-files/preview?type=owners&month=${bankA.month}`,
        ).expect(200);
        expect(res.body).toMatchObject({
          blocked: null,
          payments: [],
          leftOut: [],
          count: 0,
        });
        await send('post', '/bank-files', {
          type: 'owners',
          month: bankA.month,
          expectedCount: 1,
          expectedTotal: 100,
        }).expect(409);
      } finally {
        await db.query(
          `DELETE FROM bank_file_settings WHERE set_by = $1
              AND factory_id = (SELECT id FROM factories WHERE name = $2)`,
          [SWEEP_TAG, SECOND_FACTORY_NAME],
        );
      }
    });
  });

  /** Files: the real sign-in checks decide who may upload and who may open a file. */
  describe('uploads', () => {
    const png = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0,
    ]);
    const pdf = Buffer.from('%PDF-1.7\n%test', 'ascii');
    const ID = 'harboost/docs/3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b';
    let more: Record<'manager' | 'officer' | 'owner', string>;

    beforeAll(async () => {
      const password = readDevPassword();
      const signIn = async (path: string, phone: string) =>
        (
          (
            await request(app.getHttpServer())
              .post(path)
              .send({ phone, password })
              .expect(201)
          ).body as { accessToken: string }
        ).accessToken;
      more = {
        manager: await signIn(
          '/auth/login',
          SECOND_FACTORY_USERS.manager.phone,
        ),
        officer: await signIn(
          '/auth/login',
          SECOND_FACTORY_USERS.officer.phone,
        ),
        owner: await signIn(
          '/auth/mobile/login',
          SECOND_FACTORY_USERS.owner.phone,
        ),
      };
    });

    const upload = (
      token: string | null,
      buf: Buffer,
      name: string,
      type: string,
    ) => {
      // new bytes every time: the same bytes from another user are refused as a duplicate
      const bytes = Buffer.concat([buf, randomBytes(16)]);
      const r = request(app.getHttpServer()).post('/uploads');
      if (token) void r.set('Authorization', `Bearer ${token}`);
      return r.attach('file', bytes, { filename: name, contentType: type });
    };

    it('POST /uploads without a sign-in is 401', async () => {
      const before = uploaded.length;
      await upload(null, png, 'a.png', 'image/png').expect(401);
      expect(uploaded.length).toBe(before);
    });

    it('POST /uploads with a made-up token is 401', async () => {
      const fake = `h.${Buffer.from(JSON.stringify({ sub: '1', role: 'CollectionAgent' })).toString('base64url')}.s`;
      await upload(fake, png, 'a.png', 'image/png').expect(401);
    });

    it('a collection agent uploads a photo (201), with no address in the answer', async () => {
      const res = await upload(tokens.agent, png, 'a.png', 'image/png').expect(
        201,
      );
      expect(res.body).toEqual({
        uploadedMediaId: expect.any(Number) as number,
        publicId: ID,
        format: 'png',
        resourceType: 'image',
        sha256: expect.stringMatching(/^[0-9a-f]{64}$/) as string,
      });
      expect(uploaded.at(-1)).toEqual({
        folder: 'harboost/docs',
        mimetype: 'image/png',
      });
    });

    it('an estate owner uploads a photo (201)', async () => {
      await upload(more.owner, png, 'a.png', 'image/png').expect(201);
    });

    it('the Administrator uploads a PDF (201)', async () => {
      await upload(tokens.factory, pdf, 'a.pdf', 'application/pdf').expect(201);
    });

    it.each(['manager', 'officer'] as const)(
      'a %s may not upload (403)',
      async (who) => {
        const before = uploaded.length;
        await upload(more[who], png, 'a.png', 'image/png').expect(403);
        expect(uploaded.length).toBe(before);
      },
    );

    it('a collection agent may not upload a PDF (403)', async () => {
      await upload(tokens.agent, pdf, 'a.pdf', 'application/pdf').expect(403);
    });

    const link = (token: string | null, publicId = ID) => {
      const r = request(app.getHttpServer())
        .get('/uploads/link')
        .query({ publicId, format: 'png', resourceType: 'image' });
      return token ? r.set('Authorization', `Bearer ${token}`) : r;
    };

    it('GET /uploads/link without a sign-in is 401', async () => {
      await link(null).expect(401);
    });

    it('GET /uploads/link gives a signed-in user a link', async () => {
      for (const t of [
        tokens.agent,
        tokens.factory,
        more.owner,
        more.officer,
      ]) {
        const res = await link(t).expect(200);
        expect(res.body).toEqual({
          url: 'https://files.example.test/x',
          expiresAt: 'soon',
        });
      }
    });

    it('GET /uploads/link refuses a file outside the upload folder (400)', async () => {
      await link(tokens.factory, 'harboost/other/x').expect(400);
    });
  });

  /** People, fertilizer and holidays (F5): ids in a body, and lists that must leave out A's
   *  rows (A's employee and login ids aren't name markers, so they're checked here). */
  describe('people, fertilizer and holidays (F5)', () => {
    const idsOfA = async (sql: string) =>
      (await db.query<{ id: string }>(sql, [factoryA])).rows.map((r) => r.id);
    const firstOfA = async (sql: string) => (await idsOfA(sql))[0];
    const get = (kind: Caller, url: string) =>
      request(app.getHttpServer())
        .get(url)
        .set('Authorization', `Bearer ${tokens[kind]}`);
    const post = (kind: Caller, url: string, body: object) =>
      request(app.getHttpServer())
        .post(url)
        .set('Authorization', `Bearer ${tokens[kind]}`)
        .send(body);
    const message = (body: unknown) =>
      String((body as { message?: unknown }).message);
    const EMPLOYEE_IDS = `SELECT 'EMP-' || lpad(id::text, 4, '0') AS id FROM employees
                           WHERE factory_id = $1 ORDER BY id`;

    it("POST /employees/attendance with factory A's employee is refused like a missing one", async () => {
      const employee = await firstOfA(EMPLOYEE_IDS);
      const body = (employeeId: string) => ({
        date: localDate(new Date()),
        records: [{ employeeId, status: 'Present' }],
      });
      const ofA = await post(
        'officer',
        '/employees/attendance',
        body(employee),
      );
      const missing = await post(
        'officer',
        '/employees/attendance',
        body('EMP-9999'),
      );
      expect(ofA.status).toBeGreaterThanOrEqual(400);
      expect(ofA.status).toBe(missing.status);
      expect(message(ofA.body)).toBe(
        message(missing.body).replace('EMP-9999', employee),
      );
    });

    it("POST /admin/users and POST /admin/users/:id/link with factory A's employee answer 404", async () => {
      const employee = Number(
        await firstOfA(
          `SELECT id::text AS id FROM employees
            WHERE factory_id = $1 AND user_id IS NULL ORDER BY id`,
        ),
      );
      await post('factory', '/admin/users', {
        employeeId: employee,
        role: 'Officer',
      }).expect(404);
      const ownUser = (
        await db.query<{ id: string }>(
          `SELECT 'USR-' || lpad(user_id::text, 4, '0') AS id FROM factory_employees
            WHERE factory_id = (SELECT id FROM factories WHERE name = $1)
              AND role = 'factory_officer' ORDER BY user_id LIMIT 1`,
          [SECOND_FACTORY_NAME],
        )
      ).rows[0].id;
      await post('factory', `/admin/users/${ownUser}/link`, {
        employeeId: employee,
      }).expect(404);
    });

    it("POST /fertilizer/requests for factory A's estate answers 404", async () => {
      await post('officer', '/fertilizer/requests', {
        estateId: `EST-${String(estateA).padStart(4, '0')}`,
        items: [{ item: 'Urea Fertilizer', quantityKg: 10 }],
        paymentMethod: 'cash',
      }).expect(404);
    });

    it("POST /fertilizer/movements restocking factory A's batch answers 404", async () => {
      const batch = await firstOfA(
        `SELECT 'FB-' || lpad(id::text, 4, '0') AS id FROM fertilizer_batches
          WHERE factory_id = $1 ORDER BY id`,
      );
      await post('officer', '/fertilizer/movements', {
        type: 'Incoming',
        batchId: batch,
        quantityKg: 1,
        date: '2026-08-10',
        unitCost: 80,
      }).expect(404);
    });

    it("POST /holidays/declare/preview shows none of factory A's routes", async () => {
      const res = await post('factory', '/holidays/declare/preview', {
        from: '2099-03-02',
        to: '2099-03-03',
        name: 'Sweep closure',
        reason: 'sweep',
        paid: false,
        appliesTo: 'all',
        collectionStops: true,
      });
      expect(res.status).toBeLessThan(300);
      expect(leaked(res.body)).toEqual([]);
    });

    it.each([
      ['GET /employees', '/employees', EMPLOYEE_IDS],
      [
        'GET /admin/users',
        '/admin/users',
        `SELECT 'USR-' || lpad(user_id::text, 4, '0') AS id FROM factory_employees
          WHERE factory_id = $1 ORDER BY user_id`,
      ],
      [
        'GET /fertilizer/batches',
        '/fertilizer/batches',
        `SELECT 'FB-' || lpad(id::text, 4, '0') AS id FROM fertilizer_batches
          WHERE factory_id = $1 ORDER BY id`,
      ],
      [
        'GET /fertilizer/requests',
        '/fertilizer/requests',
        `SELECT 'FR-' || extract(year FROM created_at)::int || '-' || lpad(id::text, 4, '0') AS id
           FROM fertilizer_requests WHERE factory_id = $1 ORDER BY id`,
      ],
      [
        'GET /holidays/requests',
        '/holidays/requests',
        `SELECT id::text AS id FROM holiday_requests WHERE factory_id = $1 ORDER BY id`,
      ],
      [
        'GET /holidays?year=2099',
        '/holidays?year=2099',
        `SELECT id::text AS id FROM holidays WHERE factory_id = $1 ORDER BY id`,
      ],
    ])("%s lists none of factory A's ids", async (_name, url, sql) => {
      const ofA = await idsOfA(sql);
      expect(ofA.length).toBeGreaterThan(0);
      const res = await get('factory', url).expect(200);
      // the year view also lists shared weekly rules, whose ids aren't holidays
      const year = res.body as { holidays?: unknown; suspicious?: unknown };
      const shown = url.startsWith('/holidays?')
        ? [...idsIn(year.holidays), ...idsIn(year.suspicious)]
        : idsIn(res.body);
      const listed = new Set(shown.map(String));
      expect(ofA.filter((id) => listed.has(id))).toEqual([]);
    });
  });

  describe('estate pages, reports, search, audit and dashboard (F6)', () => {
    const idsOfA = async (sql: string, params: unknown[] = [factoryA]) =>
      (await db.query<{ id: string }>(sql, params)).rows.map((r) => r.id);
    const get = (kind: Caller, url: string) =>
      request(app.getHttpServer())
        .get(url)
        .set('Authorization', `Bearer ${tokens[kind]}`);
    const estateNameA = async () =>
      (
        await db.query<{ name: string }>(
          `SELECT name FROM estates WHERE id = $1`,
          [estateA],
        )
      ).rows[0].name;

    it("GET /search with factory A's estate name, estate number and delivery id finds nothing of A's", async () => {
      const deliveryA = (
        await idsOfA(
          `SELECT id FROM tea_collection_records WHERE factory_id = $1 ORDER BY id LIMIT 1`,
        )
      )[0];
      for (const q of [
        await estateNameA(),
        `EST-${String(estateA).padStart(4, '0')}`,
        deliveryA,
      ]) {
        const res = await get('factory', `/search?q=${encodeURIComponent(q)}`);
        expect(res.status).toBe(200);
        // the answer repeats the typed term in `query`; the groups must hold nothing of A's
        const { groups } = res.body as {
          groups: { total: number; items: unknown[] }[];
        };
        expect(groups.length).toBeGreaterThan(0);
        expect(leaked(groups)).toEqual([]);
        expect(groups.map((g) => [g.total, g.items.length])).toEqual(
          groups.map(() => [0, 0]),
        );
      }
    });

    it("GET /audit lists none of factory A's entries", async () => {
      const ofA = await idsOfA(
        `SELECT id FROM audit_logs WHERE factory_id = $1 ORDER BY id`,
      );
      expect(ofA.length).toBeGreaterThan(0);
      const res = await get('factory', '/audit').expect(200);
      const listed = new Set(idsIn(res.body).map(String));
      expect(ofA.filter((id) => listed.has(id))).toEqual([]);
      const search = await get('factory', '/audit?search=Sweep%20audit').expect(
        200,
      );
      expect(search.body).toEqual([]);
    });

    it("GET /reports/collection filtered to factory A's estate counts and lists nothing of A's", async () => {
      const res = await get(
        'factory',
        `/reports/collection?from=2000-01-01&to=2099-12-31&estateId=${estateA}`,
      ).expect(200);
      expect(leaked(res.body)).toEqual([]);
      const body = res.body as {
        topEstates: unknown[];
        table: { totals: { factoryKg: number; estateKg: number } };
      };
      expect(body.topEstates).toEqual([]);
      expect([body.table.totals.factoryKg, body.table.totals.estateKg]).toEqual(
        [0, 0],
      );
    });

    it("GET /reports/expenses and the leaf-purchase report show none of factory A's entries or estates", async () => {
      const entries = await idsOfA(
        `SELECT id FROM expense_entries WHERE factory_id = $1 ORDER BY id`,
      );
      expect(entries.length).toBeGreaterThan(0);
      const expenses = await get(
        'factory',
        '/reports/expenses?from=2000-01-01&to=2099-12-31&groupBy=entry',
      ).expect(200);
      const text = JSON.stringify(expenses.body);
      expect(entries.filter((id) => text.includes(JSON.stringify(id)))).toEqual(
        [],
      );
      const leaf = await get(
        'factory',
        '/reports/leaf-purchases?from=2000-01-01&to=2099-12-31',
      ).expect(200);
      expect(leaked(leaf.body)).toEqual([]);
    });
  });

  describe('rates, settings and permissions per factory (F8a)', () => {
    const idsOfA = async (table: string) =>
      (
        await db.query<{ id: string }>(
          `SELECT id::text AS id FROM ${table} WHERE factory_id = $1 ORDER BY id`,
          [factoryA],
        )
      ).rows.map((r) => r.id);
    const asB = (method: 'get' | 'put' | 'patch' | 'post', url: string) =>
      request(app.getHttpServer())
        [method](url)
        .set('Authorization', `Bearer ${tokens.factory}`);
    const ofB = async <T extends object>(sql: string) =>
      (await db.query<T>(sql, [SECOND_FACTORY_NAME])).rows;

    it.each([
      ['/admin/grade-rates', 'grade_rates'],
      ['/admin/transport-rates', 'transport_rates'],
      ['/fertilizer/prices', 'fertilizer_item_prices'],
      ['/fertilizer/items', 'supply_items'],
      ['/reports/expense-categories', 'expense_categories'],
    ])("GET %s lists none of factory A's rows", async (url, table) => {
      const ofA = await idsOfA(table);
      expect(ofA.length).toBeGreaterThan(0);
      const res = await asB('get', url).expect(200);
      const listed = new Set(idsIn(res.body).map(String));
      expect(ofA.filter((id) => listed.has(id))).toEqual([]);
    });

    it("B's Administrator changes B's permissions, holiday type, weekly rule and settings; A's stay as they were", async () => {
      // the permission matrix: B's own cells only
      const before = await asB('get', '/admin/permissions').expect(200);
      const matrix = before.body as Record<string, Record<string, string>>;
      const level = matrix.Officer.estateOwners === 'view' ? 'edit' : 'view';
      await asB('put', '/admin/permissions')
        .send({
          entries: [{ role: 'Officer', module: 'estateOwners', level }],
          reason: 'cross-factory sweep',
        })
        .expect(200);
      expect(
        await ofB<{ level: string }>(
          `SELECT level FROM role_permissions
            WHERE factory_id = (SELECT id FROM factories WHERE name = $1)
              AND role = 'Officer' AND module = 'estateOwners'`,
        ),
      ).toEqual([{ level }]);

      // B's holiday type, weekly holiday, week start and a factory setting
      await asB('patch', '/holidays/types/closure')
        .send({ paid: true, workAllowed: false })
        .expect((r) => expect(r.status).toBeLessThan(300));
      expect(
        await ofB<{ paid: boolean }>(
          `SELECT paid FROM holiday_types
            WHERE factory_id = (SELECT id FROM factories WHERE name = $1) AND type = 'closure'`,
        ),
      ).toEqual([{ paid: true }]);
      await asB('post', '/holidays/weekly')
        .send({
          category: 'factory',
          weekdays: [0, 6],
          effectiveFrom: '2099-01-04',
        })
        .expect((r) => expect([201, 409]).toContain(r.status));
      await asB('patch', '/holidays/settings')
        .send({ weekStartsOn: 1 })
        .expect((r) => expect(r.status).toBeLessThan(300));
      await asB('put', '/admin/settings')
        .send({ settings: { expenses: { editWindowDays: 5 } } })
        .expect(200);
      expect(
        await ofB<{ v: unknown }>(
          `SELECT value->'editWindowDays' AS v FROM factory_settings
            WHERE factory_id = (SELECT id FROM factories WHERE name = $1) AND key = 'expenses'`,
        ),
      ).toEqual([{ v: 5 }]);
      // F8b: the platform's session & security settings are not a factory's to change
      const security = async () =>
        (
          await db.query<{ v: unknown }>(
            `SELECT value AS v FROM system_settings WHERE key = 'security'`,
          )
        ).rows;
      const securityBefore = await security();
      const refused = await asB('put', '/admin/settings')
        .send({
          settings: {
            expenses: { editWindowDays: 4 },
            security: { portalIdleMinutes: 30 },
          },
        })
        .expect(403);
      expect((refused.body as { message: string }).message).toBe(
        'This setting is managed by the platform.',
      );
      expect(await security()).toEqual(securityBefore);
      expect(
        await ofB<{ v: unknown }>(
          `SELECT value->'editWindowDays' AS v FROM factory_settings
            WHERE factory_id = (SELECT id FROM factories WHERE name = $1) AND key = 'expenses'`,
        ),
      ).toEqual([{ v: 5 }]);
      const shown = await asB('get', '/admin/settings').expect(200);
      expect((shown.body as { readOnlyKeys: string[] }).readOnlyKeys).toEqual([
        'security',
      ]);
      // A's copies are checked by the hashes in the last test
    });

    it("Restore defaults (#190): B's Administrator gets the one default list; B's Officer is refused", async () => {
      const res = await asB('get', '/admin/permissions/defaults').expect(200);
      expect(res.body).toEqual(defaultMatrix());
      await request(app.getHttpServer())
        .get('/admin/permissions/defaults')
        .set('Authorization', `Bearer ${tokens.officer}`)
        .expect(403);
    });
  });

  it("leaves factory A's rows unchanged", async () => {
    expect(await tableHashes()).toEqual(before);
  });
});
