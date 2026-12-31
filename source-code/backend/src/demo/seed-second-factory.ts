/**
 * `npm run seed:second-factory`: adds a second, active factory ("factory B") to a LOCAL
 * database that already has `npm run seed`, for the cross-factory sweep test
 * (test/cross-factory.e2e-spec.ts) and for trying two factories by hand.
 *
 * Factory B gets an Administrator, a Manager, an Officer, one collection agent, one route and
 * one approved estate, and the default permissions and settings (no money rates: "not set"). Every name carries SECOND_FACTORY_MARKER, so the sweep can tell B's rows
 * from A's. Safe to run again (find-or-create). Test values only: the seeds' dev password
 * (never printed).
 *
 * The platform keeps one factory active at a time (`activationRefusal()`); this seed writes the
 * row directly, on a local database only, so the separation can be tested before that lifts.
 */
import * as bcrypt from 'bcrypt';
import { Client } from 'pg';
import { AGENT_JOB_ROLE } from '../employees/employee-roles';
import { assertLocalDatabaseUrl, assertLocalServer } from '../local-db-guard';
import { provisionFactory } from '../platform/factory-defaults';
import { defaultRouteCode } from '../route-management/route-code';
import { readDevPassword } from './dev-password';

export const SECOND_FACTORY_MARKER = 'XFB';
export const SECOND_FACTORY_NAME = `${SECOND_FACTORY_MARKER} Second Factory`;

/** Phones reserved for factory B (no other seed uses 07790000xx). */
export const SECOND_FACTORY_USERS = {
  admin: { phone: '0779000001', role: 'factory_admin', nic: '199900000101' },
  manager: {
    phone: '0779000002',
    role: 'factory_manager',
    nic: '199900000102',
  },
  officer: {
    phone: '0779000003',
    role: 'factory_officer',
    nic: '199900000103',
  },
  agent: { phone: '0779000004', role: 'collection_agent', nic: '199900000104' },
  owner: { phone: '0779000005', role: 'estate_owner', nic: '199900000105' },
} as const;

const ROUTE_NAME = `${SECOND_FACTORY_MARKER} Route 1`;
const ESTATE_NAME = `${SECOND_FACTORY_MARKER} Estate 1`;

async function one<T>(db: Client, sql: string, params: unknown[]): Promise<T> {
  const r = await db.query<T & Record<string, unknown>>(sql, params);
  if (!r.rows[0]) throw new Error(`No row from: ${sql.split('\n')[0]}`);
  return r.rows[0];
}

async function findOrCreate(
  db: Client,
  findSql: string,
  findParams: unknown[],
  insertSql: string,
  insertParams: unknown[],
): Promise<number> {
  const found = await db.query<{ id: number }>(findSql, findParams);
  if (found.rows[0]) return found.rows[0].id;
  return (await one<{ id: number }>(db, insertSql, insertParams)).id;
}

async function upsertUser(
  db: Client,
  phone: string,
  role: string,
  name: string,
  hash: string,
): Promise<number> {
  return (
    await one<{ id: number }>(
      db,
      `INSERT INTO users (phone, password_hash, role, name) VALUES ($1, $2, $3, $4)
       ON CONFLICT (phone) DO UPDATE SET password_hash = EXCLUDED.password_hash
       RETURNING id`,
      [phone, hash, role, name.slice(0, 32)],
    )
  ).id;
}

export async function seedSecondFactory(db: Client): Promise<number> {
  const factoryId = await findOrCreate(
    db,
    `SELECT id FROM factories WHERE name = $1`,
    [SECOND_FACTORY_NAME],
    `INSERT INTO factories (name, location, status, accepting_new_suppliers)
     VALUES ($1, 'Badulla', 'active', true) RETURNING id`,
    [SECOND_FACTORY_NAME],
  );
  await db.query(`UPDATE factories SET status = 'active' WHERE id = $1`, [
    factoryId,
  ]);
  // the defaults every factory gets (F8a); no money rates, so B shows the "not set" refusals
  await provisionFactory(db, factoryId, { date: '2019-01-01', by: 'seed' });

  const hash = await bcrypt.hash(readDevPassword(), 10);
  const label: Record<string, string> = {
    admin: 'Admin',
    manager: 'Manager',
    officer: 'Officer',
    agent: 'Agent',
  };

  const factoryEmployeeIds: Record<string, number> = {};
  for (const key of ['admin', 'manager', 'officer', 'agent'] as const) {
    const u = SECOND_FACTORY_USERS[key];
    const name = `${SECOND_FACTORY_MARKER} ${label[key]}`;
    const userId = await upsertUser(db, u.phone, u.role, name, hash);
    factoryEmployeeIds[key] = (
      await one<{ id: number }>(
        db,
        `INSERT INTO factory_employees (user_id, factory_id, name, nic, role)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (user_id) DO UPDATE SET factory_id = EXCLUDED.factory_id,
           name = EXCLUDED.name, role = EXCLUDED.role
         RETURNING id`,
        [userId, factoryId, name, u.nic, u.role],
      )
    ).id;
    if (key === 'agent') {
      const agentId = (
        await one<{ id: number }>(
          db,
          `INSERT INTO collection_agents (employee_id, factory_id, is_available)
           VALUES ($1, $2, true)
           ON CONFLICT (employee_id) DO UPDATE SET factory_id = EXCLUDED.factory_id
           RETURNING id`,
          [factoryEmployeeIds[key], factoryId],
        )
      ).id;
      const hrId = (
        await one<{ id: number }>(
          db,
          `INSERT INTO employees
             (user_id, name, nic, contact, role, factory_id, department, hire_date, employment_type, status, has_login)
           VALUES ($1, $2, $3, $4, $5, $6, 'Logistics', '2026-01-01', 'Permanent', 'Active', TRUE)
           ON CONFLICT (nic) DO UPDATE SET user_id = EXCLUDED.user_id, status = 'Active',
             factory_id = EXCLUDED.factory_id
           RETURNING id`,
          [userId, name, u.nic, u.phone, AGENT_JOB_ROLE, factoryId],
        )
      ).id;
      await db.query(
        `UPDATE collection_agents SET hr_employee_id = $2 WHERE id = $1`,
        [agentId, hrId],
      );
    }
  }

  const routeId = await findOrCreate(
    db,
    `SELECT id FROM routes WHERE factory_id = $1 AND name = $2`,
    [factoryId, ROUTE_NAME],
    `INSERT INTO routes (factory_id, name, code) VALUES ($1, $2, $3) RETURNING id`,
    [factoryId, ROUTE_NAME, defaultRouteCode(ROUTE_NAME)],
  );

  const o = SECOND_FACTORY_USERS.owner;
  const ownerName = `${SECOND_FACTORY_MARKER} Owner`;
  const ownerUserId = await upsertUser(db, o.phone, o.role, ownerName, hash);
  const ownerId = (
    await one<{ id: number }>(
      db,
      `INSERT INTO tea_estate_owners (user_id, name, nic)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`,
      [ownerUserId, ownerName, o.nic],
    )
  ).id;
  const estateId = await findOrCreate(
    db,
    `SELECT id FROM estates WHERE owner_id = $1 AND name = $2`,
    [ownerId, ESTATE_NAME],
    `INSERT INTO estates (owner_id, name, location) VALUES ($1, $2, 'Badulla') RETURNING id`,
    [ownerId, ESTATE_NAME],
  );
  await db.query(
    `UPDATE estates SET route_id = $2, route_name = $3, route_stop_order = 1, status = 'active'
      WHERE id = $1`,
    [estateId, routeId, ROUTE_NAME],
  );
  await db.query(
    `INSERT INTO estate_factory_memberships
         (estate_id, factory_id, status, route_id, supplier_no, payout_method,
          requested_at, decided_at, decided_by_name)
     SELECT $1, $2, 'approved', $3, '0001', 'cash', now(), now(), 'Seed'
      WHERE NOT EXISTS (SELECT 1 FROM estate_factory_memberships
                         WHERE estate_id = $1 AND factory_id = $2)`,
    [estateId, factoryId, routeId],
  );
  return factoryId;
}

async function main(): Promise<void> {
  // never the hosted database: the URL must be local, and so must the server (local-db-guard.ts)
  assertLocalDatabaseUrl(process.env.DATABASE_URL);
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    await assertLocalServer(db);
    const factoryId = await seedSecondFactory(db);
    console.log(
      `Seeded second factory #${factoryId} (${SECOND_FACTORY_NAME}): admin, manager, officer, agent, route, approved estate. Phones 0779000001-05, the seeds' dev password.`,
    );
  } finally {
    await db.end();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
