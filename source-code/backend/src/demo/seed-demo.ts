/**
 * Demo data for testing Performance (and Attendance, Dispatch history, Collections, Fertilizer)
 * — LOCAL DATABASE ONLY.
 *
 *   npm run seed:demo         create (idempotent: already seeded → only re-prints the figures)
 *   npm run seed:demo -- --write-expected   also rewrite docs/demo-seed-expected.md
 *   npm run seed:demo:reset   delete exactly the demo rows
 *
 * Every row it inserts is recorded in `demo_seed_rows` (created here, outside migrations), so
 * reset deletes exactly those rows — newest first, which respects the foreign keys — and
 * nothing else. It refuses any database that isn't on this machine.
 *
 * No services are called (they send notifications, cover offers, outbox rows and audit
 * entries). Rows go in with plain SQL in ONE transaction, after demo-plan.ts has checked them
 * against the business rules. No payroll, settlements, stock movements, notifications or
 * audit rows are created.
 *
 * So the money pages can be shown end to end, it also sets up what paying needs: clearly fake
 * bank details (DEMO BANK, account numbers made of zeros) on the demo estates and staff — one
 * estate and one staff member are left without, to show the "no bank details" block — a monthly
 * transport charge from August 2026, and the bank-file start month. Base-seed staff are UPDATEd,
 * not inserted: each change is kept in `demo_seed_updates` with the old values, and reset puts
 * them back (unless someone changed them since).
 *
 * The one exception to "exactly the demo rows": the demo's spare agent is an Active employee, so
 * the app itself writes rows for him (a Pending payroll row, his day status…). Reset clears those
 * first — see spare-cleanup.ts for which, and when it refuses instead.
 */
import 'dotenv/config';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { mkdirSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { Client } from 'pg';
import { assertLocalDatabaseUrl, assertLocalServer } from '../local-db-guard';
import {
  addDays,
  type Assignment,
  buildPlan,
  DEMO_ACTOR,
  DEMO_SPARE_AGENT,
  type DemoContext,
  mulberry32,
} from './demo-plan';
import { loadFacts, loadRows } from './demo-db';
import {
  DEMO_FERTILIZER_ITEM,
  demoPriceSnapshot,
  loadDemoPrices,
} from './demo-price';
import { demoEstatePoint } from './demo-estate-points';
import { expectedFor, renderReport } from './demo-expected';
import { SPARE_OWN_ROWS, spareRefusal } from './spare-cleanup';
import {
  seedComplaint,
  seedFertilizerComplaint,
  staffId,
  type ComplaintSeed,
} from './seed-complaints';
import {
  seededFactoryId,
  stampSeededRows,
  withSeededFactory,
} from './stamp-factory';
import { AGENT_JOB_ROLE } from '../employees/employee-roles';
import { defaultRouteCode } from '../route-management/route-code';

const START = '2026-05-01';
const ATTENDANCE_START = '2026-08-01';
const END = '2026-11-05';
/** Clearly not a real bank: the bank-file rules only need the three fields filled, digits only. */
const DEMO_BANK = {
  bank_name: 'DEMO BANK (not real)',
  bank_branch: 'Demo branch',
};
const demoAccount = (serial: number) =>
  `000000${String(serial).padStart(6, '0')}`;
/** Left without bank details, so the settlement run shows the block (a factory-1 estate). */
export const DEMO_NO_BANK_ESTATE = 'Wattegodde Estate (demo)';
/** The base seed's staff member without bank details, left so payroll shows the block. */
export const DEMO_NO_BANK_STAFF = 'T. Rajapaksa';
const TRANSPORT_FROM = '2026-08-01';
const TRANSPORT_CHARGE = 1500;
const BANK_FILE_START = '2026-08';
export const REPORT = join(
  __dirname,
  '..',
  '..',
  '..',
  '..',
  'docs',
  'demo-seed-expected.md',
);

const ESTATE_NAMES = [
  'Ambewela',
  'Bogawantalawa',
  'Craig',
  'Dunsinane',
  'Edinburgh',
  'Fairyland',
  'Glenloch',
  'Hapugastalawa',
  'Ingestre',
  'Jetwing',
  'Kenmare',
  'Labookellie',
  'Mahagastota',
  'Nanu Oya',
  'Oliphant',
  'Pedro',
  'Queensberry',
  'Radella',
  'Somerset',
  'Tillyrie',
  'Uda Radella',
  'Venture',
  'Wattegodde',
  'Yoxford',
  'Agarapatana',
  'Bearwell',
  'Concordia',
  'Delmar',
  'Elbedde',
  'Frotoft',
  'Galaha',
  'Hatale',
  'Imboolpitiya',
  'Kotiyagala',
  'Loinorn',
  'Melfort',
];

// ── safety ────────────────────────────────────────────────────────────────

// The URL must be local (host and any host / hostaddr parameter), and so must the server once
// connected — an ssh tunnel can make the hosted database answer on 127.0.0.1 (local-db-guard.ts).

// ── registry ──────────────────────────────────────────────────────────────

async function ensureRegistry(db: Client): Promise<void> {
  await db.query(`CREATE TABLE IF NOT EXISTS demo_seed_rows (
    id         SERIAL PRIMARY KEY,
    table_name VARCHAR(60) NOT NULL,
    row_key    JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  // changes to rows the demo didn't create (base-seed staff), with the values to put back
  await db.query(`CREATE TABLE IF NOT EXISTS demo_seed_updates (
    id         SERIAL PRIMARY KEY,
    table_name VARCHAR(60) NOT NULL,
    row_key    JSONB NOT NULL,
    old_values JSONB NOT NULL,
    new_values JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
}

async function updateCount(db: Client): Promise<number> {
  const exists = await db.query<{ t: string | null }>(
    `SELECT to_regclass('public.demo_seed_updates') AS t`,
  );
  if (!exists.rows[0].t) return 0;
  return Number(
    (
      await db.query<{ count: string }>(
        'SELECT count(*) FROM demo_seed_updates',
      )
    ).rows[0].count,
  );
}

/** UPDATE one existing row and record its old values, so reset can put them back. */
async function update(
  db: Client,
  table: string,
  key: Record<string, unknown>,
  values: Record<string, unknown>,
): Promise<void> {
  const keyCols = Object.keys(key);
  const cols = Object.keys(values);
  const where = keyCols.map((c, i) => `${c} = $${i + 1}`).join(' AND ');
  const keyArgs = keyCols.map((c) => key[c]);
  const before = (
    await db.query(
      `SELECT ${cols.join(', ')} FROM ${table} WHERE ${where} FOR UPDATE`,
      keyArgs,
    )
  ).rows[0] as Record<string, unknown> | undefined;
  if (!before) throw new Error(`${table} ${JSON.stringify(key)} not found.`);
  await db.query(
    `UPDATE ${table} SET ${cols.map((c, i) => `${c} = $${keyCols.length + i + 1}`).join(', ')} WHERE ${where}`,
    [...keyArgs, ...cols.map((c) => values[c])],
  );
  await db.query(
    'INSERT INTO demo_seed_updates (table_name, row_key, old_values, new_values) VALUES ($1, $2, $3, $4)',
    [
      table,
      JSON.stringify(key),
      JSON.stringify(before),
      JSON.stringify(values),
    ],
  );
}

async function registryCount(db: Client): Promise<number> {
  const exists = await db.query<{ t: string | null }>(
    `SELECT to_regclass('public.demo_seed_rows') AS t`,
  );
  if (!exists.rows[0].t) return 0;
  return Number(
    (await db.query<{ count: string }>('SELECT count(*) FROM demo_seed_rows'))
      .rows[0].count,
  );
}

/** INSERT one row and record its primary key in the registry. */
async function insert(
  db: Client,
  table: string,
  row: Record<string, unknown>,
  key: string[] = ['id'],
): Promise<Record<string, unknown>> {
  row = await withSeededFactory(db, table, row);
  const cols = Object.keys(row);
  const res = await db.query(
    `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING ${key.join(', ')}`,
    cols.map((c) => {
      const v = row[c];
      return v !== null && typeof v === 'object' && !(v instanceof Date)
        ? JSON.stringify(v)
        : v;
    }),
  );
  const k = res.rows[0] as Record<string, unknown>;
  const rowKey = Object.fromEntries(
    key.map((c) => [c, k[c] instanceof Date ? isoDate(k[c]) : k[c]]),
  );
  await db.query(
    'INSERT INTO demo_seed_rows (table_name, row_key) VALUES ($1, $2)',
    [table, JSON.stringify(rowKey)],
  );
  return k;
}

const isoDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const at = (date: string, time: string) => `${date}T${time}:00+05:30`;

// ── seed ──────────────────────────────────────────────────────────────────

export async function seed(db: Client): Promise<void> {
  await ensureRegistry(db);
  if ((await registryCount(db)) > 0) {
    console.log(
      'Demo data is already seeded — nothing inserted. (npm run seed:demo:reset removes it.)\n',
    );
    return;
  }
  const rng = mulberry32(7);
  const one = async <T>(sql: string, args: unknown[] = []) =>
    (await db.query(sql, args)).rows[0] as T;
  const all = async <T>(sql: string, args: unknown[] = []) =>
    (await db.query(sql, args)).rows as T[];

  // who is who — in the demo's factory only (the oldest one, the one `npm run seed` made). Another
  // factory (seed:second-factory) has its own route, agent, staff and owner: the demo leaves them be.
  const factory = await one<{ id: number }>(
    'SELECT id FROM factories ORDER BY id LIMIT 1',
  );
  const agents = await all<{ id: number; employeeId: number; name: string }>(
    `SELECT ca.id, e.id AS "employeeId", e.name FROM collection_agents ca JOIN employees e ON e.id = ca.hr_employee_id WHERE e.status = 'Active' AND ca.factory_id = $1 ORDER BY ca.id`,
    [factory.id],
  );
  const byName = (n: string) => {
    const a = agents.find((x) => x.name === n);
    if (!a)
      throw new Error(
        `Agent ${n} not found — the demo stories need the five existing agents.`,
      );
    return a.id;
  };
  const staff = await all<{
    id: number;
    name: string;
    role: string;
    category: 'factory' | 'office';
  }>(
    `SELECT e.id, e.name, e.role, e.category FROM employees e WHERE e.status = 'Active' AND (e.factory_id = $1 OR e.factory_id IS NULL) AND NOT EXISTS (SELECT 1 FROM collection_agents ca WHERE ca.hr_employee_id = e.id) ORDER BY e.id`,
    [factory.id],
  );
  const staffBy = (
    pred: (s: (typeof staff)[number]) => boolean,
    what: string,
  ) => {
    const s = staff.find(pred);
    if (!s) throw new Error(`No ${what} among the staff.`);
    return s.id;
  };
  // every owner except one whose estates are all on another factory's routes
  const owners = await all<{
    id: number;
    name: string;
    user_id: number | null;
  }>(
    `SELECT o.id, o.name, o.user_id FROM tea_estate_owners o
      WHERE NOT (
        EXISTS (SELECT 1 FROM estates es JOIN routes r ON r.id = es.route_id WHERE es.owner_id = o.id AND r.factory_id <> $1)
        AND NOT EXISTS (SELECT 1 FROM estates es JOIN routes r ON r.id = es.route_id WHERE es.owner_id = o.id AND r.factory_id = $1)
      )
      ORDER BY o.id`,
    [factory.id],
  );
  // the price each demo request was approved at (a delivery is charged from it)
  const prices = await loadDemoPrices(db, factory.id);

  // the holiday calendar must already cover the period — never invented here
  const facts = await loadFacts(db);
  for (const m of [
    '2026-05',
    '2026-06',
    '2026-07',
    '2026-08',
    '2026-09',
    '2026-10',
    '2026-11',
  ]) {
    if (
      !facts.holidays.some(
        (h) =>
          h.date.startsWith(m) && (h.type === 'poya' || h.type === 'public'),
      )
    ) {
      throw new Error(
        `No Poya or public holiday found for ${m}. Run \`npm run seed:holidays\` first (Sri Lanka's 2026 holidays from a saved file, no internet needed) — the seed doesn't invent holiday dates.`,
      );
    }
  }

  // 1. two demo routes (Route 6: Tue/Fri, Route 7: Wed/Sat) and their permanent agents
  const route6 = await insert(db, 'routes', {
    factory_id: factory.id,
    name: 'Route 6 (demo)',
    code: defaultRouteCode('Route 6 (demo)'),
  });
  const route7 = await insert(db, 'routes', {
    factory_id: factory.id,
    name: 'Route 7 (demo)',
    code: defaultRouteCode('Route 7 (demo)'),
  });
  for (const [r, days] of [
    [route6.id, [2, 5]],
    [route7.id, [3, 6]],
  ] as [number, number[]][]) {
    for (const wd of days)
      await insert(
        db,
        'route_schedule_weekdays',
        { route_id: r, weekday: wd },
        ['route_id', 'weekday'],
      );
  }
  const PER = byName('N. Perera');
  const SIL = byName('D. Silva');
  const perm = (
    route: number,
    agent: number,
    from: string,
    to: string | null,
  ) =>
    insert(db, 'route_assignments', {
      route_id: route,
      factory_id: factory.id,
      agent_id: agent,
      type: 'PERMANENT',
      status: 'ACTIVE',
      valid_from: from,
      valid_to: to,
      created_by: DEMO_ACTOR,
      accepted_at: at(from, '06:00'),
      reason: 'Demo seed',
    });
  await perm(route6.id as number, PER, START, null);
  await perm(route7.id as number, PER, START, '2026-10-19');
  await perm(route7.id as number, SIL, '2026-10-20', null);

  // 2. about 6 demo estates on every route, owned by the existing owners
  const routes = await all<{ id: number; name: string; factory_id: number }>(
    'SELECT id, name, factory_id FROM routes WHERE factory_id = $1 ORDER BY id',
    [factory.id],
  );
  if (routes.length * 6 > ESTATE_NAMES.length)
    throw new Error(
      `The demo has names for ${ESTATE_NAMES.length} estates (6 a route), but the factory has ${routes.length} routes. Add names to ESTATE_NAMES in seed-demo.ts.`,
    );
  const estates: DemoContext['estates'] = [];
  let n = 0;
  for (const r of routes) {
    // demo estates go after the route's existing stops (Routes-Addendum: one place each)
    const [{ last }] = await all<{ last: number }>(
      'SELECT COALESCE(MAX(route_stop_order), 0)::int AS last FROM estates WHERE route_id = $1',
      [r.id],
    );
    for (let i = 0; i < 6; i++) {
      const owner = owners[n % owners.length];
      const name = `${ESTATE_NAMES[n]} Estate (demo)`;
      const row = await insert(db, 'estates', {
        owner_id: owner.id,
        name,
        location: 'Nuwara Eliya',
        route_id: r.id,
        route_name: r.name,
        route_stop_order: last + i + 1,
        status: 'active',
        registered_on: '2026-04-15',
        last_updated_by: DEMO_ACTOR,
        payment_method: 'bank',
        ...(name === DEMO_NO_BANK_ESTATE
          ? {}
          : { ...DEMO_BANK, bank_account: demoAccount(n + 1) }),
        // along the route's road (demo-estate-points.ts); a route without a corridor: near town
        lat: demoEstatePoint(r.name, i)?.[0] ?? 6.95 + rng() * 0.1,
        lng: demoEstatePoint(r.name, i)?.[1] ?? 80.75 + rng() * 0.1,
      });
      // an approved supplier of the route's factory (Multi-Factory-Addendum §4)
      await insert(db, 'estate_factory_memberships', {
        estate_id: row.id,
        factory_id: r.factory_id,
        status: 'approved',
        route_id: r.id,
        supplier_no: String(row.id).padStart(4, '0'),
        payout_method: 'bank',
        decided_at: new Date(),
        decided_by_name: DEMO_ACTOR,
      });
      estates.push({
        id: row.id as number,
        name,
        routeId: r.id,
        ownerName: owner.name,
      });
      n += 1;
    }
  }

  // 2b. three estates owners added in the app, asking to join (the portal's Estate Requests):
  // no route until approved; two waiting, one rejected and still inside its waiting period
  const ownerUsers = owners;
  const DAY = 86_400_000;
  const now = Date.now();
  const asking: {
    name: string;
    acres: string;
    point: [number, number] | null;
    askedDaysAgo: number;
    rejected?: { daysAgo: number; reason: string };
  }[] = [
    {
      name: 'Kirigala Estate (demo)',
      acres: '3.20',
      point: [6.9712, 80.7841],
      askedDaysAgo: 5,
    },
    {
      name: 'Dunhinda Estate (demo)',
      acres: '1.75',
      point: null,
      askedDaysAgo: 2,
    },
    {
      name: 'Pattipola Estate (demo)',
      acres: '0.80',
      point: null,
      askedDaysAgo: 9,
      rejected: {
        daysAgo: 3,
        reason: 'Outside our collection area for now (demo)',
      },
    },
  ];
  for (const [i, a] of asking.entries()) {
    const owner = ownerUsers[i % ownerUsers.length];
    const row = await insert(db, 'estates', {
      owner_id: owner.id,
      name: a.name,
      location: 'Nuwara Eliya',
      address: `${a.name.replace(' (demo)', '')}, Nuwara Eliya`,
      area_acres: a.acres,
      route_id: null,
      route_name: null,
      status: 'active',
      registered_on: isoDate(new Date(now - (a.askedDaysAgo + 1) * DAY)),
      last_updated_by: DEMO_ACTOR,
      payment_method: 'bank',
      lat: a.point?.[0] ?? null,
      lng: a.point?.[1] ?? null,
    });
    const decided = a.rejected
      ? new Date(now - a.rejected.daysAgo * DAY)
      : null;
    await insert(db, 'estate_factory_memberships', {
      estate_id: row.id,
      factory_id: factory.id,
      status: a.rejected ? 'rejected' : 'pending',
      requested_by: owner.user_id,
      requested_at: new Date(now - a.askedDaysAgo * DAY),
      decided_at: decided,
      decided_by_name: decided ? DEMO_ACTOR : null,
      decision_reason: a.rejected?.reason ?? null,
      reapply_after: decided ? new Date(decided.getTime() + 14 * DAY) : null,
    });
  }

  // 3. the plan, checked against the rules
  const schedules = new Map<
    number,
    {
      weekdays: number[];
      overrides: { date: string; kind: 'ADD' | 'CANCEL' }[];
    }
  >();
  for (const r of routes) schedules.set(r.id, { weekdays: [], overrides: [] });
  for (const w of await all<{ route_id: number; weekday: number }>(
    'SELECT route_id, weekday FROM route_schedule_weekdays',
  ))
    schedules.get(w.route_id)?.weekdays.push(Number(w.weekday));
  for (const o of await all<{
    route_id: number;
    date: string;
    kind: 'ADD' | 'CANCEL';
  }>(
    `SELECT route_id, to_char(date,'YYYY-MM-DD') date, kind FROM route_schedule_overrides`,
  ))
    schedules.get(o.route_id)?.overrides.push({ date: o.date, kind: o.kind });
  const assignments = await all<Assignment>(
    `SELECT id, route_id AS "routeId", agent_id AS "agentId", type, status, to_char(valid_from,'YYYY-MM-DD') AS "validFrom", to_char(valid_to,'YYYY-MM-DD') AS "validTo" FROM route_assignments WHERE type = 'PERMANENT' AND factory_id = $1`,
    [factory.id],
  );
  const existing = await all<{ k: string }>(
    `SELECT employee_id || ':' || to_char(date,'YYYY-MM-DD') AS k FROM employee_attendance`,
  );
  const ctx: DemoContext = {
    start: START,
    attendanceStart: ATTENDANCE_START,
    end: END,
    facts,
    routes: routes.map((r) => ({
      id: r.id,
      name: r.name,
      schedule: schedules.get(r.id)!,
    })),
    assignments,
    estates,
    agents,
    staff,
    existingAttendance: new Set(existing.map((x) => x.k)),
    agentId: {
      SEN: byName('R. Senanayake'),
      GUN: byName('W. Gunaratne'),
      WEE: byName('K. Weerasinghe'),
      PER,
      SIL,
    },
    staffId: {
      DRIVER: staffBy((s) => s.role === 'Driver', 'Driver'),
      KPERERA: staffBy((s) => s.name === 'K. Perera', 'K. Perera'),
      NSILVA: staffBy((s) => s.name === 'N. Silva', 'N. Silva'),
      SFERNANDO: staffBy((s) => s.name === 'S. Fernando', 'S. Fernando'),
    },
  };
  const plan = buildPlan(ctx);

  // 4. covers (2 accepted, 1 declined)
  for (const c of plan.covers) {
    await insert(db, 'route_assignments', {
      route_id: c.routeId,
      factory_id: factory.id,
      agent_id: c.agentId,
      type: 'COVER',
      status: c.status,
      valid_from: c.date,
      valid_to: c.date,
      created_by: DEMO_ACTOR,
      covers_assignment_id: c.coversAssignmentId,
      reason: 'Demo seed: covering an absence',
      accepted_at: c.status === 'ACTIVE' ? at(c.date, '05:40') : null,
      responded_at: at(c.date, '05:40'),
      expires_at: at(c.date, '05:50'),
      created_at: at(c.date, '05:35'),
    });
  }

  // 5. collections and their grade lines
  for (const c of plan.collections) {
    const timeline = [
      {
        by: 'Estate owner',
        status: 'Submitted',
        timestamp: `${addDays(c.date, -1)}T18:00:00`,
      },
      {
        by: DEMO_ACTOR,
        status: 'Approved',
        timestamp: `${addDays(c.date, -1)}T19:00:00`,
      },
      {
        by: 'System',
        status: 'Agent Assigned',
        timestamp: `${addDays(c.date, -1)}T19:00:00`,
      },
      ...(c.visited
        ? [
            {
              by: c.agentName,
              status: 'Collected',
              timestamp: `${c.date}T09:30:00`,
            },
            {
              by: DEMO_ACTOR,
              status: 'Confirmed',
              timestamp: `${c.date}T12:00:00`,
            },
          ]
        : []),
    ];
    await insert(db, 'tea_collection_records', {
      id: c.id,
      estate_id: c.estateId,
      estate_name: c.estateName,
      route_id: c.routeId,
      route_name: c.routeName,
      weight_kg: c.estateKg,
      status: c.visited ? 'confirmed' : 'agent_assigned',
      collection_date: c.date,
      agent_id: c.agentId,
      agent_name: c.agentName,
      timeline,
      last_updated_by: DEMO_ACTOR,
      last_updated_on: at(c.date, c.visited ? '12:00' : '07:00'),
      created_at: at(addDays(c.date, -1), '18:00'),
      graded_at: c.visited ? at(c.date, '12:00') : null,
      locked_at: c.visited ? at(c.date, '12:30') : null,
    });
    if (c.visited) {
      for (const [grade, kg] of [
        ['super', c.superKg],
        ['normal', c.normalKg],
      ] as const) {
        if (kg && kg > 0) {
          await insert(db, 'delivery_grade_lines', {
            delivery_id: c.id,
            grade,
            weight_kg: kg,
            graded_by: DEMO_ACTOR,
            graded_at: `${c.date} 12:00:00`,
          });
        }
      }
    }
  }

  // 5b. weight complaints (#208): grading's own on the three latest weight outliers (open,
  // acknowledged, resolved) and one an Officer raised by hand; every step is in the audit log
  {
    const officerId = await staffId(db, { role: 'factory_officer' });
    const adminId = await staffId(db, { role: 'factory_admin' });
    const visited = plan.collections
      .filter((c) => c.visited)
      .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
    const outliers = visited.filter((c) => c.outlier).slice(0, 3);
    const byHand = visited.find((c) => !c.outlier);
    const record = (t: string, row: Record<string, unknown>) =>
      insert(db, t, row);
    const gap = (c: (typeof visited)[number]) => {
      const factoryKg = (c.superKg ?? 0) + (c.normalKg ?? 0);
      const pct = ((c.estateKg - factoryKg) / c.estateKg) * 100;
      return `Estate weight ${c.estateKg} kg vs factory graded total ${Math.round(factoryKg * 100) / 100} kg (${pct.toFixed(1)}% apart).`;
    };
    const steps: NonNullable<ComplaintSeed['steps']>[] = [
      [],
      [
        {
          kind: 'acknowledged',
          userId: adminId,
          at: at(outliers[1]?.date ?? '2026-10-01', '16:00'),
        },
      ],
      [
        {
          kind: 'acknowledged',
          userId: adminId,
          at: at(outliers[2]?.date ?? '2026-10-01', '16:00'),
        },
        {
          kind: 'resolved',
          userId: adminId,
          at: at(addDays(outliers[2]?.date ?? '2026-10-01', 1), '10:00'),
          note: 'Leaf was wet after the rain: the loss is moisture. The owner agreed; weights stay as graded.',
        },
      ],
    ];
    for (const [i, c] of outliers.entries()) {
      await seedComplaint(
        db,
        factory.id,
        {
          deliveryId: c.id,
          description: gap(c),
          raisedBy: { userId: officerId, byGrading: true },
          raisedAt: at(c.date, '12:00'),
          steps: steps[i],
        },
        record,
      );
    }
    if (byHand) {
      await seedComplaint(
        db,
        factory.id,
        {
          deliveryId: byHand.id,
          description:
            'Owner says their own scale read 4 kg more at pickup. Please check the agent scale.',
          raisedBy: { userId: officerId },
          raisedAt: at(byHand.date, '15:00'),
        },
        record,
      );
    }
  }

  // 6. attendance, and the dispatch board's view of agent absences (one record, two views)
  for (const a of plan.attendance) {
    await insert(db, 'employee_attendance', {
      employee_id: a.employeeId,
      date: a.date,
      status: a.status,
      day_hours: a.dayHours,
      half: a.half,
      short_out: a.shortOut,
      short_back: a.shortBack,
      holiday_worked: a.holidayWorked,
      marked_by: DEMO_ACTOR,
      marked_at: at(a.date, '07:30'),
      source: 'portal',
      created_at: at(a.date, '07:30'),
    });
  }
  for (const x of plan.agentAbsences) {
    await insert(
      db,
      'agent_day_status',
      {
        agent_id: x.agentId,
        day: x.date,
        status: 'ABSENT',
        source: 'officer',
        reason: x.reason,
        marked_by: DEMO_ACTOR,
      },
      ['agent_id', 'day'],
    );
  }

  // 7. fertilizer requests (final: Delivered — no committed stock) and their attempts
  const delivered: {
    id: number;
    estateId: number;
    ownerId: number;
    on: string;
  }[] = [];
  for (const f of plan.fertilizer) {
    const owner = await one<{ owner_id: number }>(
      'SELECT owner_id FROM estates WHERE id = $1',
      [f.estateId],
    );
    const failures = f.attempts.filter((x) => x.outcome === 'failed').length;
    const req = await insert(db, 'fertilizer_requests', {
      estate_id: f.estateId,
      owner_id: owner.owner_id,
      item: DEMO_FERTILIZER_ITEM,
      quantity_kg: f.qtyKg,
      ...demoPriceSnapshot(prices, DEMO_FERTILIZER_ITEM, f.requestedOn),
      justification: 'Demo seed',
      owner_status: 'approved',
      factory_id: factory.id,
      factory_status: 'approved',
      origin: 'web',
      status: 'Delivered',
      approved_qty_kg: f.qtyKg,
      dispatched_qty_kg: f.qtyKg,
      delivered_qty_kg: f.qtyKg,
      decided_by: DEMO_ACTOR,
      decided_on: at(f.requestedOn, '10:00'),
      created_at: at(f.requestedOn, '09:00'),
      updated_at: at(f.attempts.at(-1)!.date, '11:00'),
      route_id: f.routeId,
      payment_method: 'cash',
      cycle_failures: failures,
    });
    delivered.push({
      id: Number(req.id),
      estateId: f.estateId,
      ownerId: owner.owner_id,
      on: f.attempts.at(-1)!.date,
    });
    for (const [i, x] of f.attempts.entries()) {
      const ok = x.outcome === 'delivered';
      await insert(db, 'fertilizer_deliveries', {
        request_id: req.id,
        attempt_no: i + 1,
        estate_id: f.estateId,
        route_id: f.routeId,
        scheduled_date: x.date,
        pickup_agent_id: f.agentId,
        handover_qty_kg: f.qtyKg,
        handover_by: DEMO_ACTOR,
        handover_at: at(x.date, '06:00'),
        agent_confirm_qty_kg: f.qtyKg,
        agent_confirmed_at: at(x.date, '06:05'),
        out_for_delivery_at: at(x.date, '07:00'),
        outcome: x.outcome,
        delivered_qty_kg: ok ? f.qtyKg : null,
        owner_name: ok ? f.ownerName : null,
        owner_confirmed_at: ok ? at(x.date, '10:00') : null,
        fail_reason: x.failReason,
        fail_note: ok ? null : 'Demo seed',
        recorded_at: at(x.date, '10:00'),
        checked_in_qty_kg: ok ? null : f.qtyKg,
        checked_in_by: ok ? null : DEMO_ACTOR,
        checked_in_at: ok ? null : at(x.date, '16:00'),
      });
    }
  }

  // 7b. fertilizer complaints (#208) on the three latest delivered requests, each raised by the
  // estate's owner the day after delivery: one open, one acknowledged by an Officer, one resolved
  // by the Administrator. Every step is in the audit log; nothing changes stock or a charge.
  {
    const officerId = await staffId(db, { role: 'factory_officer' });
    const adminId = await staffId(db, { role: 'factory_admin' });
    const latest = [...delivered]
      .sort((a, b) => b.on.localeCompare(a.on) || b.id - a.id)
      .slice(0, 3);
    const texts = [
      'Two of the bags were wet and the fertilizer had caked.',
      'One bag was torn and about 5 kg was lost on the way.',
      'The fertilizer looked darker than usual. Is it the right item?',
    ];
    for (const [i, r] of latest.entries()) {
      const ownerUser = await one<{ user_id: number }>(
        'SELECT user_id FROM tea_estate_owners WHERE id = $1',
        [r.ownerId],
      );
      const raisedAt = at(addDays(r.on, 1), '08:30');
      const steps: NonNullable<ComplaintSeed['steps']> =
        i === 0
          ? []
          : i === 1
            ? [
                {
                  kind: 'acknowledged',
                  userId: officerId,
                  at: at(addDays(r.on, 1), '11:00'),
                },
              ]
            : [
                {
                  kind: 'acknowledged',
                  userId: officerId,
                  at: at(addDays(r.on, 1), '11:00'),
                },
                {
                  kind: 'resolved',
                  userId: adminId,
                  at: at(addDays(r.on, 2), '10:00'),
                  note: 'Checked the batch: it is the right item; the colour differs by supplier lot. Nothing to replace.',
                },
              ];
      await seedFertilizerComplaint(
        db,
        factory.id,
        {
          requestId: r.id,
          description: texts[i],
          ownerUserId: ownerUser.user_id,
          raisedAt,
          steps,
        },
        (t, row) => insert(db, t, row),
      );
    }
  }

  // 8. what paying needs (see the header): transport charge, bank-file start month, staff bank
  const money = await seedMoneySetup(db, factory.id, estates);

  await seedSpareAgent(db, factory.id);

  const count = await registryCount(db);
  console.log(
    `Seeded ${count} rows: ${plan.collections.length} collections (${plan.collections.filter((c) => !c.visited).length} missed), ` +
      `${plan.attendance.length} attendance marks, ${plan.covers.length} cover requests, ${plan.fertilizer.length} fertilizer requests, ${estates.length} estates, 2 routes, ${asking.length} estates asking to join.\n` +
      `${money}\n`,
  );
}

/**
 * Section 8: what the settlement, payroll and bank-file pages need to run end to end. Each part
 * is skipped (and said) when the database already has its own value — the demo never replaces it.
 */
async function seedMoneySetup(
  db: Client,
  factoryId: number,
  estates: DemoContext['estates'],
): Promise<string> {
  const said: string[] = [];
  const noBank = estates.find((e) => e.name === DEMO_NO_BANK_ESTATE);
  if (!noBank) {
    throw new Error(
      `${DEMO_NO_BANK_ESTATE} wasn't created — the demo needs it to show the "no bank details" block.`,
    );
  }
  said.push(
    `Bank details: ${estates.length - 1} demo estates (fake DEMO BANK), ${DEMO_NO_BANK_ESTATE} left without`,
  );

  // a monthly transport charge per estate from August 2026 (the shape Factory Setup saves)
  const live = await db.query(
    `SELECT 1 FROM transport_rates
      WHERE factory_id = $1 AND basis = 'fixed_month' AND cancelled_at IS NULL LIMIT 1`,
    [factoryId],
  );
  if (live.rowCount) {
    said.push('Transport: a monthly charge is already set — left as it is');
  } else {
    await insert(db, 'transport_rates', {
      factory_id: factoryId,
      effective_date: TRANSPORT_FROM,
      basis: 'fixed_month',
      rate: TRANSPORT_CHARGE,
      minimum_charge: 0,
      basis_confirmed: true,
      never_applied: false,
      reason: 'Demo: flat monthly transport charge',
      set_by: DEMO_ACTOR,
    });
    said.push(
      `Transport: Rs. ${TRANSPORT_CHARGE.toLocaleString('en-US')} a month per estate from August 2026`,
    );
  }

  // the bank-file start month (Bank Payment Files asks for it once)
  const settings = await db.query(
    'SELECT 1 FROM bank_file_settings WHERE factory_id = $1',
    [factoryId],
  );
  const admin = await db.query<{ id: number }>(
    `SELECT id FROM users WHERE role = 'factory_admin' ORDER BY id LIMIT 1`,
  );
  if (settings.rowCount) {
    said.push('Bank-file start month: already set — left as it is');
  } else if (!admin.rows[0]) {
    said.push('Bank-file start month: not set (no Administrator login found)');
  } else {
    await insert(
      db,
      'bank_file_settings',
      {
        factory_id: factoryId,
        start_month: BANK_FILE_START,
        set_by_user_id: admin.rows[0].id,
        set_by: DEMO_ACTOR,
      },
      ['factory_id'],
    );
    said.push('Bank-file start month: August 2026');
  }

  // base-seed staff paid by bank with no details: fake ones, put back by reset
  const staff = await db.query<{ id: number }>(
    `SELECT id FROM employees
      WHERE status = 'Active' AND payment_method = 'bank'
        AND (factory_id = $1 OR factory_id IS NULL)
        AND (COALESCE(bank_name, '') = '' OR COALESCE(bank_branch, '') = '' OR COALESCE(bank_account, '') = '')
        AND name <> $2
      ORDER BY id`,
    [factoryId, DEMO_NO_BANK_STAFF],
  );
  for (const [i, e] of staff.rows.entries()) {
    await update(
      db,
      'employees',
      { id: e.id },
      { ...DEMO_BANK, bank_account: demoAccount(900 + i + 1) },
    );
  }
  said.push(
    `Staff bank details: ${staff.rows.length} base-seed staff + the demo spare (fake), ${DEMO_NO_BANK_STAFF} left without`,
  );
  return said.join('. ') + '.';
}

/**
 * The demo's own spare agent (DEMO_SPARE_AGENT): the same four rows the app's provisioning makes
 * (login, factory employee, collection agent, HR record), all in the registry, so reset removes
 * them. Inserted last, after the plan: he has no route and no history. Nobody knows the
 * password (a random one, never printed).
 */
async function seedSpareAgent(db: Client, factoryId: number): Promise<void> {
  const a = DEMO_SPARE_AGENT;
  const user = await insert(db, 'users', {
    phone: a.phone,
    password_hash: await bcrypt.hash(randomBytes(24).toString('hex'), 10),
    role: 'collection_agent',
    name: a.name,
  });
  const fe = await insert(db, 'factory_employees', {
    user_id: user.id,
    factory_id: factoryId,
    name: a.name,
    nic: a.nic,
    role: 'collection_agent',
  });
  const hr = await insert(db, 'employees', {
    user_id: user.id,
    name: a.name,
    nic: a.nic,
    contact: a.phone,
    role: AGENT_JOB_ROLE,
    department: 'Logistics',
    hire_date: END,
    employment_type: 'Permanent',
    status: 'Active',
    has_login: true,
    ...DEMO_BANK,
    bank_account: demoAccount(999),
  });
  await insert(db, 'collection_agents', {
    employee_id: fe.id,
    factory_id: factoryId,
    is_available: true,
    hr_employee_id: hr.id,
  });
}

// ── reset ─────────────────────────────────────────────────────────────────

/**
 * SQL that is true when row `x` of `table` is in the registry. Keys are compared as text: the
 * registry stores a bigint key as a string ("100") and an int as a number (5), and dates as
 * 'YYYY-MM-DD'.
 */
async function registeredSql(db: Client, table: string): Promise<string> {
  const pk = (
    await db.query<{ attname: string; type: string }>(
      `SELECT a.attname, format_type(a.atttypid, a.atttypmod) AS type FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey) WHERE i.indrelid = $1::regclass AND i.indisprimary`,
      [table],
    )
  ).rows;
  const sameKey = pk.length
    ? pk
        .map(
          (c) =>
            `r.row_key->>'${c.attname}' = ${c.type === 'date' ? `to_char(x.${c.attname}, 'YYYY-MM-DD')` : `x.${c.attname}::text`}`,
        )
        .join(' AND ')
    : `r.row_key = '{}'::jsonb`;
  return `EXISTS (SELECT 1 FROM demo_seed_rows r WHERE r.table_name = '${table}' AND ${sameKey})`;
}

/**
 * Rows the app made for the demo's spare agent that describe only him (spare-cleanup.ts):
 * removed before the reset so they don't block it. Refuses, changing nothing, when he is in a
 * Processed payroll. Returns what it cleared, for the log.
 */
async function clearSpareRows(db: Client): Promise<string | null> {
  const ids = (
    await db.query<{
      user: number;
      employee: number | null;
      agent: number | null;
    }>(
      `SELECT u.id AS "user", e.id AS employee, ca.id AS agent
         FROM users u
         JOIN demo_seed_rows r ON r.table_name = 'users' AND r.row_key->>'id' = u.id::text
         LEFT JOIN employees e ON e.user_id = u.id
         LEFT JOIN collection_agents ca ON ca.hr_employee_id = e.id
        WHERE u.phone = $1`,
      [DEMO_SPARE_AGENT.phone],
    )
  ).rows[0];
  if (!ids) return null; // demo seeded before the spare existed
  const payroll = ids.employee
    ? (
        await db.query<{ period: string; status: string }>(
          'SELECT period, status FROM payroll_runs WHERE employee_id = $1',
          [ids.employee],
        )
      ).rows
    : [];
  const refusal = spareRefusal(payroll);
  if (refusal) throw new Error(refusal);

  const cleared: string[] = [];
  for (const t of SPARE_OWN_ROWS) {
    const id = ids[t.of];
    if (id === null) continue;
    const res = await db.query(
      `DELETE FROM ${t.table} x WHERE x.${t.column} = $1${t.onlyWhere ? ` AND x.${t.onlyWhere}` : ''}
          AND NOT ${await registeredSql(db, t.table)}`,
      [id],
    );
    if (res.rowCount) cleared.push(`${t.table}: ${res.rowCount}`);
  }
  if (cleared.length === 0) return null;
  const months = [...new Set(payroll.map((p) => p.period))];
  return (
    `Cleared rows the app made for the demo's spare agent (${cleared.join(', ')})` +
    (months.length
      ? `, including his Pending payroll for ${months.join(', ')}.`
      : '.')
  );
}

/** Rows NOT in the registry that point (by foreign key) at rows that are. */
async function foreignReferences(db: Client): Promise<string[]> {
  const fks = (
    await db.query(`
      SELECT c.conrelid::regclass::text AS child, a.attname AS child_col, c.confrelid::regclass::text AS parent, af.attname AS parent_col
      FROM pg_constraint c
      JOIN pg_attribute a  ON a.attrelid = c.conrelid  AND a.attnum = c.conkey[1]
      JOIN pg_attribute af ON af.attrelid = c.confrelid AND af.attnum = c.confkey[1]
      WHERE c.contype = 'f' AND array_length(c.conkey, 1) = 1
        AND c.confrelid::regclass::text IN (SELECT DISTINCT table_name FROM demo_seed_rows)`)
  ).rows as {
    child: string;
    child_col: string;
    parent: string;
    parent_col: string;
  }[];
  const out: string[] = [];
  for (const fk of fks) {
    const res = await db.query<{ count: string }>(
      `SELECT count(*) FROM ${fk.child} x
       WHERE x.${fk.child_col}::text IN (SELECT r.row_key->>'${fk.parent_col}' FROM demo_seed_rows r WHERE r.table_name = '${fk.parent}')
         AND NOT ${await registeredSql(db, fk.child)}`,
    );
    const c = Number(res.rows[0].count);
    if (c > 0)
      out.push(
        `${c} row(s) in ${fk.child}.${fk.child_col} → demo ${fk.parent}`,
      );
  }
  return out;
}

/** Text that mentions demo data without a foreign key (audit log, notifications). */
async function softReferences(db: Client): Promise<string[]> {
  const out: string[] = [];
  const checks: [string, string][] = [
    [
      'audit_logs',
      `record ILIKE '%(demo)%' OR record LIKE '%DEMO-%' OR details ILIKE '%(demo)%' OR details LIKE '%DEMO-%' OR user_name = '${DEMO_ACTOR}'`,
    ],
    [
      'notifications',
      `title ILIKE '%(demo)%' OR body ILIKE '%(demo)%' OR body LIKE '%DEMO-%'`,
    ],
  ];
  for (const [t, where] of checks) {
    const c = Number(
      (
        await db.query<{ count: string }>(
          `SELECT count(*) FROM ${t} WHERE ${where}`,
        )
      ).rows[0].count,
    );
    if (c > 0) out.push(`${c} row(s) in ${t} mention demo data`);
  }
  return out;
}

export async function reset(db: Client): Promise<void> {
  if ((await registryCount(db)) === 0 && (await updateCount(db)) === 0) {
    console.log('No demo data to remove.');
    return;
  }
  // Demo estates seeded before memberships existed were linked by the migration, outside the
  // registry: those links are only demo data, so they go with their estates.
  await db.query(
    `DELETE FROM estate_factory_memberships m
      USING demo_seed_rows r
      WHERE r.table_name = 'estates' AND (r.row_key->>'id')::int = m.estate_id
        AND NOT EXISTS (SELECT 1 FROM demo_seed_rows x
                         WHERE x.table_name = 'estate_factory_memberships'
                           AND (x.row_key->>'id')::int = m.id)`,
  );
  const clearedSpare = await clearSpareRows(db);
  if (clearedSpare) console.log(clearedSpare);
  const refs = await foreignReferences(db);
  if (refs.length > 0) {
    throw new Error(
      `Not resetting — rows created outside the seed point at demo data:\n  ${refs.join('\n  ')}\nThey were made by using the app on demo data. Remove or re-point them first, or rebuild the demo database instead: npm run demo:rebuild`,
    );
  }
  const restored = await restoreUpdates(db);
  if (restored) console.log(restored);
  const rows = (
    await db.query(
      'SELECT table_name, row_key FROM demo_seed_rows ORDER BY id DESC',
    )
  ).rows as { table_name: string; row_key: Record<string, unknown> }[];
  let deleted = 0;
  for (const r of rows) {
    const cols = Object.keys(r.row_key);
    const res = await db.query(
      `DELETE FROM ${r.table_name} WHERE ${cols.map((c, i) => `${c} = $${i + 1}`).join(' AND ')}`,
      cols.map((c) => r.row_key[c]),
    );
    deleted += res.rowCount ?? 0;
  }
  await db.query('DROP TABLE IF EXISTS demo_seed_rows');
  console.log(`Removed ${deleted} demo rows (of ${rows.length} recorded).`);
  const soft = await softReferences(db);
  console.log(
    soft.length
      ? `Still mentioning demo data:\n  ${soft.join('\n  ')}`
      : 'Nothing else references demo data.',
  );
}

/**
 * Puts back what the seed changed on rows it didn't create, newest change first. A value that
 * isn't the one the seed wrote any more was changed by someone since: it is left alone and named.
 */
/** Column values as text, for comparing what is there with what the seed wrote. */
const asText = (v: unknown): string =>
  v === null || v === undefined ? '' : JSON.stringify(v);

async function restoreUpdates(db: Client): Promise<string | null> {
  if ((await updateCount(db)) === 0) {
    await db.query('DROP TABLE IF EXISTS demo_seed_updates');
    return null;
  }
  const rows = (
    await db.query(
      'SELECT table_name, row_key, old_values, new_values FROM demo_seed_updates ORDER BY id DESC',
    )
  ).rows as {
    table_name: string;
    row_key: Record<string, unknown>;
    old_values: Record<string, unknown>;
    new_values: Record<string, unknown>;
  }[];
  let restored = 0;
  const kept: string[] = [];
  for (const r of rows) {
    const keyCols = Object.keys(r.row_key);
    const where = keyCols.map((c, i) => `${c} = $${i + 1}`).join(' AND ');
    const keyArgs = keyCols.map((c) => r.row_key[c]);
    const cols = Object.keys(r.new_values);
    const now = (
      await db.query(
        `SELECT ${cols.join(', ')} FROM ${r.table_name} WHERE ${where}`,
        keyArgs,
      )
    ).rows[0] as Record<string, unknown> | undefined;
    if (!now) continue; // the row is gone: nothing to put back
    const same = cols.every((c) => asText(now[c]) === asText(r.new_values[c]));
    if (!same) {
      kept.push(`${r.table_name} ${JSON.stringify(r.row_key)}`);
      continue;
    }
    await db.query(
      `UPDATE ${r.table_name} SET ${cols.map((c, i) => `${c} = $${keyCols.length + i + 1}`).join(', ')} WHERE ${where}`,
      [...keyArgs, ...cols.map((c) => r.old_values[c] ?? null)],
    );
    restored += 1;
  }
  await db.query('DROP TABLE demo_seed_updates');
  return (
    `Put back ${restored} base-seed row${restored === 1 ? '' : 's'} the demo had changed (staff bank details).` +
    (kept.length
      ? `\nLeft as they are (changed since the demo seed): ${kept.join(', ')}`
      : '')
  );
}

// ── report ────────────────────────────────────────────────────────────────

/** The expected-figures document, computed from the rows now in the database. */
export async function expectedReport(db: Client): Promise<string> {
  const rows = await loadRows(db, END);
  return (
    renderReport(
      [
        {
          title: 'October 2026',
          people: expectedFor(rows, '2026-10-01', '2026-10-31'),
        },
        {
          title: 'Last 3 months (August – October 2026)',
          people: expectedFor(rows, '2026-08-01', '2026-10-31'),
        },
      ],
      rows.tolerancePct,
    ) + '\n'
  );
}

/**
 * Prints the figures. Writes docs/demo-seed-expected.md only with --write-expected: the file
 * changes on purpose, never as a side effect of seeding (demo-expected.check.spec.ts compares it
 * with a fresh seed).
 */
async function report(db: Client): Promise<void> {
  const text = await expectedReport(db);
  console.log(text);
  if (process.argv.includes('--write-expected')) {
    mkdirSync(dirname(REPORT), { recursive: true });
    writeFileSync(REPORT, text);
    console.log(`Saved to ${REPORT}`);
  } else {
    console.log(
      `Not saved. To update ${REPORT} on purpose: npm run seed:demo -- --write-expected`,
    );
  }
}

async function main(): Promise<void> {
  assertLocalDatabaseUrl(process.env.DATABASE_URL);
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    await assertLocalServer(db);
    await db.query('BEGIN');
    if (process.argv.includes('--reset')) await reset(db);
    else {
      await seed(db);
      await stampSeededRows(db, await seededFactoryId(db));
    }
    await db.query('COMMIT');
    if (!process.argv.includes('--reset')) await report(db);
  } catch (err) {
    await db.query('ROLLBACK');
    console.error((err as Error).message);
    process.exitCode = 1;
  } finally {
    await db.end();
  }
}

// run as a script; imported by the opt-in checks without running
if (require.main === module) void main();
