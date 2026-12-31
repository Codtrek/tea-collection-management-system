/**
 * #190 on a real database: Admin → Users & Roles → Restore defaults.
 * - `GET /admin/permissions/defaults` is the one default list, for Administrators only (a
 *   Manager given view on Administration still gets 403);
 * - a restore saves only when the portal sends exactly the server's list of changes (409 for a
 *   partial or stale list, nothing written);
 * - it writes the defaults for cells the factory never had, repairs a dropped Administrator
 *   cell, and can never lock the Administrator out;
 * - only the restoring factory changes (factory B here; factory A is the control).
 *
 * Runs with the cross-factory suite: a LOCAL database with `migration:run`, `seed` and
 * `seed:second-factory`, and DATABASE_URL set explicitly. Factory B's permission rows are saved
 * before and put back after, so a rerun (and the other suites) start the same.
 */
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { Client } from 'pg';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { defaultMatrix } from '../src/auth/default-permissions';
import { readDevPassword } from '../src/demo/dev-password';
import {
  SECOND_FACTORY_NAME,
  SECOND_FACTORY_USERS,
} from '../src/demo/seed-second-factory';
import {
  assertLocalDatabaseUrl,
  assertLocalServer,
} from '../src/local-db-guard';

jest.setTimeout(120_000);

// unique per run, so a rerun on the same database finds only its own audit row
const REASON = `Restored the default permissions (e2e #190, ${Date.now()})`;
const ADMIN_A_PHONE = '0771234567';

const noLimit: ThrottlerStorage = {
  increment: () =>
    Promise.resolve({
      totalHits: 1,
      timeToExpire: 60,
      isBlocked: false,
      timeToBlockExpire: 0,
    }),
};

type Who = 'adminA' | 'adminB' | 'officerB' | 'managerB';
type Matrix = Record<string, Record<string, string>>;
interface Row {
  role: string;
  module: string;
  level: string;
}

describe('Restore default role permissions (#190)', () => {
  let app: INestApplication<App>;
  let db: Client;
  let factoryB: number;
  let savedB: Row[] = [];
  const tokens = {} as Record<Who, string>;

  const as = (who: Who, method: 'get' | 'put', url: string) =>
    request(app.getHttpServer())
      [method](url)
      .set('Authorization', `Bearer ${tokens[who]}`);
  const rowsOf = async (factoryId: number) =>
    (
      await db.query<Row>(
        `SELECT role, module, level FROM role_permissions
          WHERE factory_id = $1 ORDER BY role, module`,
        [factoryId],
      )
    ).rows;
  const setB = (role: string, module: string, level: string) =>
    db.query(
      `INSERT INTO role_permissions (factory_id, role, module, level)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (module, role, factory_id) DO UPDATE SET level = EXCLUDED.level`,
      [factoryB, role, module, level],
    );
  const dropB = (role: string, module: string) =>
    db.query(
      `DELETE FROM role_permissions WHERE factory_id = $1 AND role = $2 AND module = $3`,
      [factoryB, role, module],
    );
  /** What the portal's review lists: every cell whose level differs from the default. */
  const changesFor = (saved: Matrix, defaults: Matrix) =>
    Object.entries(defaults).flatMap(([role, keys]) =>
      Object.entries(keys)
        .filter(
          ([module, level]) => (saved[role]?.[module] ?? 'none') !== level,
        )
        .map(([module, level]) => ({ role, module, level })),
    );
  const putBack = async () => {
    if (!factoryB || savedB.length === 0) return;
    await db.query('DELETE FROM role_permissions WHERE factory_id = $1', [
      factoryB,
    ]);
    for (const r of savedB) await setB(r.role, r.module, r.level);
  };

  beforeAll(async () => {
    assertLocalDatabaseUrl(process.env.DATABASE_URL);
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    await assertLocalServer(db);
    factoryB = (
      await db.query<{ id: number }>(
        'SELECT id FROM factories WHERE name = $1',
        [SECOND_FACTORY_NAME],
      )
    ).rows[0].id;
    savedB = await rowsOf(factoryB);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage)
      .useValue(noLimit)
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
    await app.init();
    const jobs = app.get(SchedulerRegistry);
    jobs.getCronJobs().forEach((job) => void job.stop());
    jobs.getIntervals().forEach((name) => jobs.deleteInterval(name));
    jobs.getTimeouts().forEach((name) => jobs.deleteTimeout(name));

    const password = readDevPassword();
    const signIn = async (phone: string) =>
      (
        (
          await request(app.getHttpServer())
            .post('/auth/login')
            .send({ phone, password })
            .expect(201)
        ).body as { accessToken: string }
      ).accessToken;
    tokens.adminA = await signIn(ADMIN_A_PHONE);
    tokens.adminB = await signIn(SECOND_FACTORY_USERS.admin.phone);
    tokens.officerB = await signIn(SECOND_FACTORY_USERS.officer.phone);
    tokens.managerB = await signIn(SECOND_FACTORY_USERS.manager.phone);
  });

  afterAll(async () => {
    await putBack().catch(() => undefined);
    await app?.close();
    await db?.end();
  });

  it("restores B's matrix to the one default list; A's stays as it was; the Administrator keeps full access", async () => {
    // the seed's first factory (A); B is the second factory's seed
    const factoryA = (
      await db.query<{ id: number }>(
        'SELECT id FROM factories WHERE name <> $1 ORDER BY id LIMIT 1',
        [SECOND_FACTORY_NAME],
      )
    ).rows[0].id;
    const beforeA = await rowsOf(factoryA);

    // B customises: the Officer gets more on routes, the Manager is given view on Administration,
    // B's Administrator's dashboard row and the Officer's collection row are dropped
    await setB('Officer', 'routes', 'approve');
    await setB('Manager', 'administration', 'view');
    await dropB('Administrator', 'dashboard');
    await dropB('Officer', 'collection');

    // the defaults: B's Administrator only; the Officer and the Manager are refused, the Manager
    // even with view on Administration
    const defaults = (
      await as('adminB', 'get', '/admin/permissions/defaults').expect(200)
    ).body as Matrix;
    expect(defaults).toEqual(defaultMatrix());
    await as('officerB', 'get', '/admin/permissions/defaults').expect(403);
    await as('managerB', 'get', '/admin/permissions/defaults').expect(403);
    // B's Administrator, missing the dashboard row, is refused there before the restore
    await as('adminB', 'get', '/dashboard/summary').expect(403);

    const saved = (await as('adminB', 'get', '/admin/permissions').expect(200))
      .body as Matrix;
    const entries = changesFor(saved, defaults);
    expect(entries).toEqual(
      expect.arrayContaining([
        { role: 'Officer', module: 'routes', level: defaults.Officer.routes },
        { role: 'Manager', module: 'administration', level: 'none' },
        { role: 'Administrator', module: 'dashboard', level: 'approve' },
        {
          role: 'Officer',
          module: 'collection',
          level: defaults.Officer.collection,
        },
      ]),
    );

    // a partial list → 409, nothing written
    const beforeRefused = await rowsOf(factoryB);
    const refused = await as('adminB', 'put', '/admin/permissions')
      .send({
        entries: entries.slice(1),
        reason: REASON,
        restoredDefaults: true,
      })
      .expect(409);
    expect((refused.body as { message: string }).message).toContain(
      'Press it again',
    );
    expect(await rowsOf(factoryB)).toEqual(beforeRefused);
    // the Manager can't restore either
    await as('managerB', 'put', '/admin/permissions')
      .send({ entries, reason: REASON, restoredDefaults: true })
      .expect(403);

    // the full list → saved
    const res = await as('adminB', 'put', '/admin/permissions')
      .send({ entries, reason: REASON, restoredDefaults: true })
      .expect(200);
    expect(res.body).toEqual(defaults);
    const afterB = await rowsOf(factoryB);
    const portalRows = afterB.filter((r) => r.role !== 'ReceivingOfficer');
    for (const r of portalRows)
      expect(r.level).toBe(defaults[r.role][r.module]);
    expect(portalRows).toHaveLength(
      Object.values(defaults).reduce(
        (n, keys) => n + Object.keys(keys).length,
        0,
      ),
    );

    // one audit row, in B, with the reason
    const audit = (
      await db.query<{ action: string; details: string; factory_id: number }>(
        `SELECT action, details, factory_id FROM audit_logs WHERE reason = $1`,
        [REASON],
      )
    ).rows;
    expect(audit).toEqual([
      expect.objectContaining({
        action: 'Restored default role permissions',
        factory_id: factoryB,
      }),
    ]);
    expect(audit[0].details).toContain(
      'Administrator · dashboard: none → approve',
    );

    // no lockout: B's Administrator still runs Administration, and the repaired dashboard works
    await as('adminB', 'get', '/admin/permissions').expect(200);
    await as('adminB', 'get', '/admin/settings').expect(200);
    await as('adminB', 'get', '/admin/users').expect(200);
    await as('adminB', 'get', '/dashboard/summary').expect(200);
    const level = defaults.Officer.estateOwners === 'view' ? 'edit' : 'view';
    await as('adminB', 'put', '/admin/permissions')
      .send({
        entries: [{ role: 'Officer', module: 'estateOwners', level }],
        reason: REASON,
      })
      .expect(200);

    // the Officer's next request follows the restored level; the Manager lost Administration
    await as('officerB', 'get', '/routes').expect(200);
    await as('managerB', 'get', '/admin/permissions').expect(403);

    // factory A untouched; A's Administrator gets the same defaults (one list)
    expect(await rowsOf(factoryA)).toEqual(beforeA);
    const defaultsA = await as(
      'adminA',
      'get',
      '/admin/permissions/defaults',
    ).expect(200);
    expect(defaultsA.body).toEqual(defaults);
  });
});
