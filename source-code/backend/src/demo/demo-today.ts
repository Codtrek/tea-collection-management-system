/**
 * `npm run seed:demo:today` — LOCAL DATABASE ONLY. Rebuilds TODAY's dispatch scenario on top of
 * the demo data (`npm run seed:demo` first), so the dispatch map has something real to show:
 *
 *   Route A — on route: 6 stops (5 tea requests + 1 fertilizer-only), 3 done, last fix 2 min ago
 *   Route B — covered: the owner is absent, an agent with no route today covers it; 1 of 5 done,
 *             last fix 15 min ago (faded marker)
 *   Route C — not started: 4 stops, no shift, no fix → "hasn't started a shift" after the start time
 *
 * Plus 1–2 fertilizer deliveries per route, GPS fixes every 2 minutes along the way, and a
 * one-day ADD schedule override for any route that doesn't run today. The demo estates are first
 * moved onto real roads around Nuwara Eliya (demo-estate-points.ts); other estates are only
 * reported, never changed.
 *
 * Safe to run again: every row it inserts is recorded in `demo_seed_rows` with batch = 'today',
 * and the next run deletes exactly those rows (newest first) before building a fresh "today" —
 * so yesterday's scenario is replaced too. `npm run seed:demo:reset` removes them with the rest.
 * One transaction; plain SQL, no services (no notifications, audit rows or stock movements).
 * Agents who already have a status or GPS fixes today from the app (or seed:today-pings) are
 * left alone.
 */
import 'dotenv/config';
import { Client } from 'pg';
import { ATTENDANCE_ABSENT } from '../dispatch/agent-attendance-link.service';
import { localDate, localTime } from '../dispatch/dispatch-map';
import { weekdayOf } from '../dispatch/route-schedule.service';
import { assertLocalDatabaseUrl, assertLocalServer } from '../local-db-guard';
import {
  DEMO_ESTATE_POINTS,
  demoEstatePoint,
  type LatLng,
  TOWN,
} from './demo-estate-points';
import { DEMO_ACTOR, addDays, mulberry32 } from './demo-plan';
import {
  DEMO_FERTILIZER_ITEM,
  demoPriceSnapshot,
  loadDemoPrices,
} from './demo-price';
import {
  demoKg,
  pickScenario,
  planRole,
  type Role,
  type ScenarioAgent,
  type ScenarioRoute,
  trail,
} from './demo-today-plan';
import {
  seededFactoryId,
  stampSeededRows,
  withSeededFactory,
} from './stamp-factory';

const BATCH = 'today';
/** Too early: the scenario needs ~2.5 hours of today behind it. */
const EARLIEST = '03:00';
/** Further than this from town counts as "far away" in the estate report. */
const FAR_KM = 30;

type Db = Client;

const isoDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** INSERT one row and record it in the registry under this batch. */
async function insert(
  db: Db,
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
    // pg parses a DATE as local midnight: read it back with the local getters (as seed-demo.ts)
    key.map((c) => [c, k[c] instanceof Date ? isoDate(k[c]) : k[c]]),
  );
  await db.query(
    'INSERT INTO demo_seed_rows (table_name, row_key, batch) VALUES ($1, $2, $3)',
    [table, JSON.stringify(rowKey), BATCH],
  );
  return k;
}

/** Deletes the previous "today" rows, newest first (children before parents). */
async function removePreviousBatch(db: Db): Promise<number> {
  const rows = (
    await db.query<{
      id: number;
      table_name: string;
      row_key: Record<string, unknown>;
    }>(
      'SELECT id, table_name, row_key FROM demo_seed_rows WHERE batch = $1 ORDER BY id DESC',
      [BATCH],
    )
  ).rows;
  let deleted = 0;
  for (const r of rows) {
    const cols = Object.keys(r.row_key);
    try {
      const res = await db.query(
        `DELETE FROM ${r.table_name} WHERE ${cols.map((c, i) => `${c} = $${i + 1}`).join(' AND ')}`,
        cols.map((c) => r.row_key[c]),
      );
      deleted += res.rowCount ?? 0;
    } catch (err) {
      throw new Error(
        `Could not remove the previous "today" row ${r.table_name} ${JSON.stringify(r.row_key)}: ${(err as Error).message}\n` +
          'Something made in the app points at it (e.g. grading a demo record). Remove that first, or run npm run seed:demo:reset.',
      );
    }
  }
  await db.query('DELETE FROM demo_seed_rows WHERE batch = $1', [BATCH]);
  return deleted;
}

/** Moves the demo estates onto their road points; returns how many changed. */
async function placeDemoEstates(db: Db): Promise<number> {
  const rows = (
    await db.query<{
      id: number;
      route: string | null;
      lat: string | null;
      lng: string | null;
    }>(
      `SELECT e.id, r.name AS route, e.lat, e.lng FROM estates e
         LEFT JOIN routes r ON r.id = e.route_id
        WHERE e.id::text IN (SELECT row_key->>'id' FROM demo_seed_rows WHERE table_name = 'estates')
        ORDER BY e.route_id, e.id`,
    )
  ).rows;
  const index = new Map<string, number>();
  let changed = 0;
  for (const e of rows) {
    if (!e.route) continue;
    const i = index.get(e.route) ?? 0;
    index.set(e.route, i + 1);
    const p = demoEstatePoint(e.route, i);
    if (!p) continue;
    if (Number(e.lat) === p[0] && Number(e.lng) === p[1]) continue;
    await db.query('UPDATE estates SET lat = $2, lng = $3 WHERE id = $1', [
      e.id,
      p[0],
      p[1],
    ]);
    changed += 1;
  }
  return changed;
}

const km = (a: LatLng, b: LatLng) => {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(toRad(b[0] - a[0]) / 2) ** 2 +
    Math.cos(toRad(a[0])) *
      Math.cos(toRad(b[0])) *
      Math.sin(toRad(b[1] - a[1]) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
};

/** Estates the demo doesn't own that have no coordinates or sit far away — reported, never changed. */
async function estateReport(db: Db): Promise<string[]> {
  const rows = (
    await db.query<{
      name: string;
      status: string;
      lat: string | null;
      lng: string | null;
    }>(
      `SELECT name, status, lat, lng FROM estates
        WHERE id::text NOT IN (SELECT row_key->>'id' FROM demo_seed_rows WHERE table_name = 'estates')
        ORDER BY id`,
    )
  ).rows;
  const out: string[] = [];
  for (const e of rows) {
    if (e.lat === null || e.lng === null)
      out.push(`${e.name} (${e.status}): no coordinates — not on the map`);
    else {
      const d = km(TOWN, [Number(e.lat), Number(e.lng)]);
      if (d > FAR_KM)
        out.push(
          `${e.name} (${e.status}): ${d.toFixed(0)} km from Nuwara Eliya`,
        );
    }
  }
  return out;
}

async function main(): Promise<void> {
  assertLocalDatabaseUrl(process.env.DATABASE_URL);
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    await assertLocalServer(db);
    const exists = await db.query<{ t: string | null }>(
      `SELECT to_regclass('public.demo_seed_rows') AS t`,
    );
    const base = exists.rows[0].t
      ? Number(
          (
            await db.query<{ count: string }>(
              'SELECT count(*) FROM demo_seed_rows',
            )
          ).rows[0].count,
        )
      : 0;
    if (base === 0)
      throw new Error(
        'No demo data here — run npm run seed:demo first (today’s scenario is built on its routes and estates).',
      );
    const now = new Date();
    if (localTime(now) < EARLIEST)
      throw new Error(
        `It's ${localTime(now)} — run this after ${EARLIEST}: the scenario puts about 2.5 hours of today's work behind the agents.`,
      );
    await db.query('BEGIN');
    await db.query(
      'ALTER TABLE demo_seed_rows ADD COLUMN IF NOT EXISTS batch VARCHAR(20)',
    );
    const removed = await removePreviousBatch(db);
    const moved = await placeDemoEstates(db);
    const report = await build(db, now);
    await stampSeededRows(db, await seededFactoryId(db));
    await db.query('COMMIT');

    const done = [
      removed ? `Replaced the previous "today" (${removed} rows).` : '',
      moved ? `Moved ${moved} demo estates onto their roads.` : '',
    ].filter(Boolean);
    if (done.length) console.log(done.join(' '));
    console.log(report.join('\n'));
    const odd = await estateReport(db);
    console.log(
      odd.length
        ? `\nEstates outside the demo, left as they are:\n  ${odd.join('\n  ')}`
        : '\nEvery other estate has coordinates near Nuwara Eliya.',
    );
  } catch (err) {
    await db.query('ROLLBACK').catch(() => undefined);
    console.error((err as Error).message);
    process.exitCode = 1;
  } finally {
    await db.end();
  }
}

async function build(db: Db, now: Date): Promise<string[]> {
  const today = localDate(now);
  const all = async <T>(sql: string, args: unknown[] = []) =>
    (await db.query(sql, args)).rows as T[];
  const minAgo = (m: number) => new Date(now.getTime() - m * 60_000);
  const rng = mulberry32(Number(today.replace(/-/g, '')));

  // ── the facts the scenario is chosen from ──
  const routes = await all<{ id: number; name: string; factory_id: number }>(
    'SELECT id, name, factory_id FROM routes ORDER BY id',
  );
  const weekdays = await all<{ route_id: number; weekday: number }>(
    'SELECT route_id, weekday FROM route_schedule_weekdays',
  );
  const overrides = await all<{ route_id: number; kind: 'ADD' | 'CANCEL' }>(
    'SELECT route_id, kind FROM route_schedule_overrides WHERE date = $1',
    [today],
  );
  const owners = await all<{ id: number; route_id: number; agent_id: number }>(
    `SELECT DISTINCT ON (route_id) id, route_id, agent_id FROM route_assignments
      WHERE type = 'PERMANENT' AND status = 'ACTIVE' AND valid_from <= $1 AND (valid_to IS NULL OR valid_to >= $1)
      ORDER BY route_id, valid_from DESC, id DESC`,
    [today],
  );
  const estates = await all<{
    id: number;
    name: string;
    route_id: number;
    owner_id: number;
    owner_name: string;
    lat: string;
    lng: string;
  }>(
    `SELECT e.id, e.name, e.route_id, e.owner_id, o.name AS owner_name, e.lat, e.lng FROM estates e
       JOIN tea_estate_owners o ON o.id = e.owner_id
      WHERE e.status = 'active' AND e.lat IS NOT NULL AND e.lng IS NOT NULL
        AND e.id::text IN (SELECT row_key->>'id' FROM demo_seed_rows WHERE table_name = 'estates')
      ORDER BY e.route_id, e.id`,
  );
  const agents = await all<{
    id: number;
    name: string;
    employee_id: number | null;
    busy: boolean;
    spare: boolean;
  }>(
    `SELECT ca.id, COALESCE(e.name, fe.name) AS name, ca.hr_employee_id AS employee_id,
            ca.id::text IN (SELECT row_key->>'id' FROM demo_seed_rows
                             WHERE table_name = 'collection_agents' AND batch IS NULL) AS spare,
            (EXISTS (SELECT 1 FROM agent_day_status d WHERE d.agent_id = ca.id AND d.day = $1)
             OR EXISTS (SELECT 1 FROM agent_location_pings p WHERE p.agent_id = ca.id AND p.recorded_at >= $2)) AS busy
       FROM collection_agents ca
       LEFT JOIN employees e ON e.id = ca.hr_employee_id
       LEFT JOIN factory_employees fe ON fe.id = ca.employee_id
      WHERE e.id IS NULL OR e.status = 'Active'
      ORDER BY ca.id`,
    [today, `${today}T00:00:00+05:30`],
  );
  const factory = (
    await all<{ id: number }>('SELECT id FROM factories ORDER BY id LIMIT 1')
  )[0];
  // today's requests were approved 2 days ago, at the price in force then
  const price = demoPriceSnapshot(
    await loadDemoPrices(db, factory.id),
    DEMO_FERTILIZER_ITEM,
    addDays(today, -2),
  );
  const profile = (
    await all<{ value: { lat?: number | null; lng?: number | null } }>(
      `SELECT value FROM factory_settings WHERE key = 'factoryProfile' AND factory_id = $1`,
      [factory.id],
    )
  )[0]?.value;
  const origin: LatLng =
    typeof profile?.lat === 'number' && typeof profile?.lng === 'number'
      ? [profile.lat, profile.lng]
      : TOWN;

  const wd = weekdayOf(today);
  const scenarioRoutes: ScenarioRoute[] = routes.map((r) => {
    const o = overrides.find((x) => x.route_id === r.id);
    const owner = owners.find((x) => x.route_id === r.id);
    return {
      id: r.id,
      name: r.name,
      scheduledToday: o
        ? o.kind === 'ADD'
        : weekdays.some((w) => w.route_id === r.id && Number(w.weekday) === wd),
      cancelledToday: o?.kind === 'CANCEL',
      owner: owner ? { agentId: owner.agent_id, assignmentId: owner.id } : null,
      estates: estates
        .filter((e) => e.route_id === r.id)
        .map((e) => ({
          id: e.id,
          name: e.name,
          lat: Number(e.lat),
          lng: Number(e.lng),
        })),
    };
  });
  const scenarioAgents: ScenarioAgent[] = agents.map((a) => ({
    id: a.id,
    name: a.name,
    busyToday: a.busy,
    spare: a.spare,
  }));
  const scenario = pickScenario(scenarioRoutes, scenarioAgents);
  const agentName = (id: number) => agents.find((a) => a.id === id)!.name;
  const cover = scenario.coverAgentId;

  // ── schedule: a one-day ADD for routes that don't run today ──
  for (const routeId of scenario.addOverrides) {
    await insert(db, 'route_schedule_overrides', {
      route_id: routeId,
      date: today,
      kind: 'ADD',
      reason: "Demo seed: today's dispatch scenario",
      created_by: DEMO_ACTOR,
    });
  }

  const report: string[] = [`Today's dispatch scenario (${today}):`];
  let seq = 0;
  const mmdd = today.slice(5).replace('-', '');
  let pingCount = 0;

  for (const { role, route, ownerId } of scenario.roles) {
    const plan = planRole(role, route.estates);
    const agentId = role === 'B' ? cover : ownerId;
    const name = agentName(agentId);

    // ── who is working ──
    if (role === 'B') {
      // the owner is absent (attendance is the record; the board's day status is its view)
      await insert(
        db,
        'agent_day_status',
        {
          agent_id: ownerId,
          day: today,
          status: 'ABSENT',
          source: 'officer',
          reason: ATTENDANCE_ABSENT,
          marked_by: DEMO_ACTOR,
        },
        ['agent_id', 'day'],
      );
      const employeeId = agents.find((a) => a.id === ownerId)?.employee_id;
      if (employeeId) {
        const taken = await all<{ id: number }>(
          'SELECT id FROM employee_attendance WHERE employee_id = $1 AND date = $2',
          [employeeId, today],
        );
        if (taken.length === 0)
          await insert(db, 'employee_attendance', {
            employee_id: employeeId,
            date: today,
            status: 'Absent',
            marked_by: DEMO_ACTOR,
            marked_at: minAgo(90),
            source: 'dispatch',
            created_at: minAgo(90),
          });
      }
      await insert(db, 'route_assignments', {
        route_id: route.id,
        factory_id: routes.find((r) => r.id === route.id)!.factory_id,
        agent_id: cover,
        type: 'COVER',
        status: 'ACTIVE',
        valid_from: today,
        valid_to: today,
        created_by: DEMO_ACTOR,
        covers_assignment_id: route.owner!.assignmentId,
        reason: 'Demo seed: covering an absence today',
        accepted_at: minAgo(75),
        responded_at: minAgo(75),
        expires_at: minAgo(65),
        created_at: minAgo(80),
      });
    }
    if (plan.shiftMinAgo !== null) {
      await insert(
        db,
        'agent_day_status',
        {
          agent_id: agentId,
          day: today,
          status: 'AVAILABLE',
          source: 'self',
          shift_started_at: minAgo(plan.shiftMinAgo),
        },
        ['agent_id', 'day'],
      );
    }

    // ── the stops ──
    const estateRow = (id: number) => estates.find((e) => e.id === id)!;
    for (const s of plan.stops) {
      const e = estateRow(s.estate.id);
      const visited = s.doneMinAgo !== null ? minAgo(s.doneMinAgo) : null;
      if (s.tea) {
        seq += 1;
        const yesterday = addDays(today, -1);
        await insert(db, 'tea_collection_records', {
          id: `DEMO-T${mmdd}-${String(seq).padStart(2, '0')}`,
          estate_id: e.id,
          estate_name: e.name,
          route_id: route.id,
          route_name: route.name,
          weight_kg: demoKg(e.id),
          status: visited ? 'collected' : 'agent_assigned',
          collection_date: today,
          agent_id: agentId,
          agent_name: name,
          timeline: [
            {
              by: e.owner_name,
              status: 'Submitted',
              timestamp: `${yesterday}T12:30:00.000Z`,
            },
            {
              by: DEMO_ACTOR,
              status: 'Approved',
              timestamp: `${yesterday}T13:30:00.000Z`,
            },
            {
              by: 'System',
              status: 'Agent Assigned',
              timestamp: `${yesterday}T13:30:00.000Z`,
            },
            ...(visited
              ? [
                  {
                    by: name,
                    status: 'Collected',
                    timestamp: visited.toISOString(),
                  },
                ]
              : []),
          ],
          last_updated_by: visited ? name : DEMO_ACTOR,
          last_updated_on: visited ?? new Date(`${yesterday}T13:30:00.000Z`),
          created_at: new Date(`${yesterday}T12:30:00.000Z`),
        });
      }
      if (s.fertilizer) {
        const qty = s.tea ? 50 : 100;
        const started = plan.shiftMinAgo !== null;
        const status = visited
          ? 'Delivered'
          : started
            ? 'Out for delivery'
            : 'Ready for dispatch';
        const handover = started ? minAgo(plan.shiftMinAgo! - 5) : null;
        const req = await insert(db, 'fertilizer_requests', {
          estate_id: e.id,
          owner_id: e.owner_id,
          item: DEMO_FERTILIZER_ITEM,
          quantity_kg: qty,
          ...price,
          justification: 'Demo seed',
          owner_status: 'approved',
          factory_id: factory.id,
          factory_status: 'approved',
          origin: 'web',
          status,
          approved_qty_kg: qty,
          dispatched_qty_kg: started ? qty : 0,
          delivered_qty_kg: visited ? qty : 0,
          decided_by: DEMO_ACTOR,
          decided_on: new Date(`${addDays(today, -2)}T04:30:00.000Z`),
          created_at: new Date(`${addDays(today, -3)}T04:30:00.000Z`),
          updated_at: visited ?? handover ?? now,
          route_id: route.id,
          payment_method: 'cash',
          cycle_failures: 0,
        });
        await insert(db, 'fertilizer_deliveries', {
          request_id: req.id,
          attempt_no: 1,
          estate_id: e.id,
          route_id: route.id,
          scheduled_date: today,
          pickup_agent_id: agentId,
          handover_qty_kg: started ? qty : null,
          handover_by: started ? DEMO_ACTOR : null,
          handover_at: handover,
          agent_confirm_qty_kg: started ? qty : null,
          agent_confirmed_at: handover,
          out_for_delivery_at: handover,
          outcome: visited ? 'delivered' : null,
          delivered_qty_kg: visited ? qty : null,
          owner_name: visited ? e.owner_name : null,
          owner_confirmed_at: visited,
          recorded_at: visited,
        });
      }
    }

    // ── the GPS trail ──
    const fixes = trail(origin, plan);
    for (const f of fixes) {
      const t = minAgo(f.minAgo);
      await insert(db, 'agent_location_pings', {
        agent_id: agentId,
        recorded_at: t,
        received_at: new Date(t.getTime() + 4_000),
        // a few metres of GPS wobble
        lat: Number((f.at[0] + (rng() - 0.5) * 0.00008).toFixed(6)),
        lng: Number((f.at[1] + (rng() - 0.5) * 0.00008).toFixed(6)),
        accuracy_m: 6 + Math.round(rng() * 10),
        source: 'ping',
      });
    }
    pingCount += fixes.length;

    const done = plan.stops.filter((s) => s.doneMinAgo !== null).length;
    const deliveries = plan.stops.filter((s) => s.fertilizer).length;
    const label: Record<Role, string> = {
      A: 'on route',
      B: `covered for ${agentName(ownerId)} (absent)`,
      C: 'not started',
    };
    report.push(
      `  ${role}. ${route.name} — ${DEMO_ESTATE_POINTS[route.name]?.corridor ?? 'near town'}${scenario.addOverrides.includes(route.id) ? ' [one-day ADD override]' : ''}`,
      `     ${name}: ${label[role]}; ${plan.stops.length} stops, ${done} done; ${plan.stops.filter((s) => s.tea).length} tea requests, ${deliveries} fertilizer deliver${deliveries === 1 ? 'y' : 'ies'}`,
      `     ${fixes.length ? `${fixes.length} GPS fixes every 2 min since ${localTime(minAgo(plan.shiftMinAgo!))}, latest ${plan.lastFixMinAgo} min ago` : 'no shift, no GPS fix today'}`,
    );
  }
  report.push(
    `  ${pingCount} GPS fixes in all; shift starts from ${origin === TOWN ? 'Nuwara Eliya town (no factory location in Factory Setup)' : 'the factory location'}.`,
  );
  const { shiftStartTime } =
    (
      await all<{ value: { shiftStartTime?: string } }>(
        `SELECT value FROM factory_settings WHERE key = 'dispatch' AND factory_id = (SELECT min(id) FROM factories)`,
      )
    )[0]?.value ?? {};
  if (shiftStartTime && localTime(now) <= shiftStartTime)
    report.push(
      `  Note: it's before the shift start time (${shiftStartTime}), so route C's "hasn't started a shift" warning appears after ${shiftStartTime}.`,
    );
  report.push('  Open: /collections/dispatch?view=map');
  return report;
}

void main();
