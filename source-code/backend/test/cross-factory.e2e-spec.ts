/**
 * Cross-factory sweep (multi-factory separation).
 *
 * Signs in as factory B's Administrator (and B's agent) and calls every route in a switched-on
 * area (`SCOPE_ENFORCED`) with factory A's ids. Nothing of A's may come back, and nothing of A's
 * may change:
 * - a route that takes an id answers 400, 403 or 404, or an empty answer (the same as for an
 *   id that doesn't exist), never A's record;
 * - a list answers without any of A's names or ids;
 * - after the sweep, A's rows in the separated tables are byte-for-byte the same.
 *
 * Needs a LOCAL database with `migration:run`, `seed` and `seed:second-factory`, Redis, and
 * DATABASE_URL set explicitly (it refuses any other host). Run: `npm run test:e2e -- cross-factory`.
 */
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { Client } from 'pg';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { SCOPE_ENFORCED } from '../src/auth/factory-scope';
import { PORTAL_INBOX_TYPES } from '../src/inbox/inbox-types';
import { readDevPassword } from '../src/demo/dev-password';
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
  // the routes added by #182 and #159 (their areas aren't switched on yet; see the last block)
  'tea_collection_requests',
  'tea_collection_request_assignments',
  'bank_payment_files',
  'bank_payment_file_lines',
  'bank_payment_choices',
  'bank_file_settings',
];

/** Rows hashed with a filter: B's own inbox may change (read-all), A's rows may not. */
const GUARDED_QUERIES: Record<string, string> = {
  "notifications (all but factory B's)": `SELECT n FROM notifications n
     WHERE n.factory_id IS DISTINCT FROM (SELECT id FROM factories WHERE name = $1)`,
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

const sweep = loadRoutes().filter(
  (r) =>
    (r.decl?.kind === 'factory' || r.decl?.kind === 'agent') &&
    SCOPE_ENFORCED.has(r.decl.area!),
);

describe('cross-factory sweep: factory B never sees or changes factory A', () => {
  let app: INestApplication<App>;
  let db: Client;
  let factoryA: number;
  let tokens: Record<'factory' | 'agent', string>;
  let markersA: string[];
  let before: Record<string, string>;
  /** A's open collection request and an unread inbox item of one of A's staff (see beforeAll). */
  let requestA: number;
  let notificationA: number;
  /** A's bank payment file, a payment in it, one left out, and their month (see beforeAll). */
  let bankA: {
    fileId: number;
    leftOutId: number;
    addedId: number;
    addedSettlementId: string;
    settlementId: string;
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

    // A's names and ids, as they'd appear as JSON values in an answer (not route codes: short
    // codes like "R2" are suggested to every factory)
    const names = await db.query<{ v: string }>(
      `SELECT name AS v FROM routes WHERE factory_id = $1
       UNION SELECT e.name FROM estates e JOIN estate_factory_memberships m ON m.estate_id = e.id
              WHERE m.factory_id = $1
       UNION SELECT 'EST-' || lpad(m.estate_id::text, 4, '0') FROM estate_factory_memberships m
              WHERE m.factory_id = $1
       UNION SELECT name FROM factories WHERE id = $1`,
      [factoryA],
    );
    markersA = names.rows.map((r) => JSON.stringify(r.v));
    expect(markersA.length).toBeGreaterThan(3);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage)
      .useValue(noLimit)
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
    const portal = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ phone: SECOND_FACTORY_USERS.admin.phone, password })
      .expect(201);
    const agent = await request(app.getHttpServer())
      .post('/auth/agent/login')
      .send({ phone: SECOND_FACTORY_USERS.agent.phone, password })
      .expect(201);
    tokens = {
      factory: (portal.body as { accessToken: string }).accessToken,
      agent: (agent.body as { accessToken: string }).accessToken,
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

  const call = (r: RouteInfo, url: string) => {
    const agent = request(app.getHttpServer());
    const m = r.method.toLowerCase() as
      | 'get'
      | 'post'
      | 'put'
      | 'patch'
      | 'delete';
    return agent[m](url)
      .set(
        'Authorization',
        `Bearer ${tokens[r.decl!.kind as 'factory' | 'agent']}`,
      )
      .send(m === 'get' ? undefined : {});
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
    expect({
      status: res.status,
      refused: refused(res.status, res.body),
      leaked: leaked(res.body),
    }).toMatchObject({ refused: true, leaked: [] });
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

  /** Routes from #182 (agent collection requests) and #159 (portal inbox). Their areas
   *  (dispatch, insight) aren't switched on yet, so they're checked here one by one. */
  describe('routes added by #182 and #159', () => {
    it('GET /dispatch/me/collection-requests lists nothing of factory A', async () => {
      const res = await as('agent', 'get', '/dispatch/me/collection-requests');
      expect(res.status).toBeLessThan(500);
      expect(idsIn(res.body)).not.toContain(requestA);
      expect(leaked(res.body)).toEqual([]);
    });

    it.each(['accept', 'reject'])(
      "POST /dispatch/me/collection-requests/:id/%s with factory A's request is refused",
      async (action) => {
        const res = await as(
          'agent',
          'post',
          `/dispatch/me/collection-requests/${requestA}/${action}`,
        );
        expect({
          status: res.status,
          refused: refused(res.status, res.body),
        }).toMatchObject({
          refused: true,
        });
      },
    );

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

  it("leaves factory A's rows unchanged", async () => {
    expect(await tableHashes()).toEqual(before);
  });
});
