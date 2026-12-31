/**
 * #174 on a real database: the fertilizer and beneficiary supply and distribution report.
 * - its "today" figures are Fertilizer → Stock's own (`/fertilizer/positions`);
 * - its requests and delivered kg, over all time, are what the request list shows;
 * - "Register batch" now keeps its starting kg in one Incoming movement, counted once by this
 *   report and once by the Expense report;
 * - factory B never sees factory A's batches, requests or estates.
 *
 * Runs with the cross-factory suite: a LOCAL database with `migration:run`, `seed` and
 * `seed:second-factory`, and DATABASE_URL set explicitly. The batch this test registers carries
 * LOT as its lot number, in January 2001 (a month nothing else uses); it is removed before and
 * after, so a rerun starts the same.
 */
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { Client } from 'pg';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { readDevPassword } from '../src/demo/dev-password';
import {
  SECOND_FACTORY_NAME,
  SECOND_FACTORY_USERS,
} from '../src/demo/seed-second-factory';
import {
  assertLocalDatabaseUrl,
  assertLocalServer,
} from '../src/local-db-guard';
import { colomboToday } from '../src/plucking/plucking-dates';

jest.setTimeout(120_000);

const LOT = 'E2E-SUPPLY-174';
const OFFICER_PHONE = '0771234568';
const MANAGER_PHONE = '0771234569';
const JAN_2001 = 'from=2001-01-01&to=2001-01-31';

const noLimit: ThrottlerStorage = {
  increment: () =>
    Promise.resolve({
      totalHits: 1,
      timeToExpire: 60,
      isBlocked: false,
      timeToBlockExpire: 0,
    }),
};

type Who = 'officer' | 'manager' | 'staffB';

interface Report {
  items: string[];
  totals: {
    suppliedKg: number;
    deliveredKg: number;
    undatedDeliveredKg: number;
    requests: number;
    requestedKg: number;
    approvedKg: number;
  };
  byItem: {
    item: string;
    today: { onHand: number; committed: number; available: number } | null;
  }[];
  receipts: { batchRef: string; kg: number | null; source: string }[];
  noDistribution: boolean;
  everDistributed: boolean;
  options: { estates: { id: number; name: string }[] };
}

interface Position {
  item: string;
  category: string;
  onHand: number;
  committed: number;
  available: number;
}

interface RequestRow {
  id: string;
  item: string;
  quantityKg: number;
  approvedQtyKg?: number;
  deliveredQtyKg: number;
}

describe('supply and distribution report (#174)', () => {
  let app: INestApplication<App>;
  let db: Client;
  const tokens = {} as Record<Who, string>;
  const today = colomboToday();
  const allTime = `from=2000-01-01&to=${today}`;

  const as = (who: Who, method: 'get' | 'post', url: string, body?: object) =>
    request(app.getHttpServer())
      [method](url)
      .set('Authorization', `Bearer ${tokens[who]}`)
      .send(body);
  const report = async (who: Who, query: string) =>
    (await as(who, 'get', `/reports/supply?${query}`).expect(200))
      .body as Report;

  const cleanUp = async () => {
    const ids = (
      await db.query<{ id: number }>(
        `SELECT id FROM fertilizer_batches WHERE lot_number = $1`,
        [LOT],
      )
    ).rows.map((r) => r.id);
    await db.query(`DELETE FROM stock_movements WHERE batch_id = ANY($1)`, [
      ids,
    ]);
    await db.query(`DELETE FROM fertilizer_batches WHERE id = ANY($1)`, [ids]);
  };

  beforeAll(async () => {
    assertLocalDatabaseUrl(process.env.DATABASE_URL);
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    await assertLocalServer(db);
    await cleanUp();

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
    tokens.officer = await signIn(OFFICER_PHONE);
    tokens.manager = await signIn(MANAGER_PHONE);
    tokens.staffB = await signIn(SECOND_FACTORY_USERS.admin.phone);
  });

  afterAll(async () => {
    await cleanUp().catch(() => undefined);
    await app?.close();
    await db?.end();
  });

  it("shows Fertilizer → Stock's own figures for today, per kind", async () => {
    const positions = (
      await as('officer', 'get', '/fertilizer/positions').expect(200)
    ).body as Position[];
    for (const kind of ['fertilizer', 'beneficiary'] as const) {
      const r = await report('officer', `kind=${kind}&${allTime}`);
      const category = kind === 'fertilizer' ? 'Fertilizer' : 'Beneficiary';
      const mine = positions.filter((p) => p.category === category);
      for (const p of mine) {
        expect(r.byItem.find((i) => i.item === p.item)?.today).toEqual(
          expect.objectContaining({
            onHand: p.onHand,
            committed: p.committed,
            available: p.available,
          }),
        );
      }
      // no item of the other kind
      const other = positions.filter((p) => p.category !== category);
      expect(r.items).toEqual(
        expect.not.arrayContaining(other.map((p) => p.item)),
      );
    }
  });

  it('over all time, its requests and delivered kg are what the request list shows', async () => {
    const list = (
      await as('officer', 'get', '/fertilizer/requests').expect(200)
    ).body as RequestRow[];
    for (const kind of ['fertilizer', 'beneficiary'] as const) {
      const r = await report('officer', `kind=${kind}&${allTime}`);
      const rows = list.filter((x) => r.items.includes(x.item));
      const sum = (f: (x: RequestRow) => number) =>
        Math.round(rows.reduce((s, x) => s + f(x), 0) * 100) / 100;
      expect(r.totals.requests).toBe(rows.length);
      expect(r.totals.requestedKg).toBe(sum((x) => x.quantityKg));
      expect(r.totals.approvedKg).toBe(sum((x) => x.approvedQtyKg ?? 0));
      expect(
        Math.round((r.totals.deliveredKg + r.totals.undatedDeliveredKg) * 100) /
          100,
      ).toBe(sum((x) => x.deliveredQtyKg));
    }
  });

  it('says so when no beneficiary item has been distributed, and invents nothing', async () => {
    const r = await report('officer', `kind=beneficiary&${allTime}`);
    const delivered = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM fertilizer_deliveries d
         JOIN fertilizer_requests q ON q.id = d.request_id
        WHERE q.factory_id = (SELECT id FROM factories WHERE name <> $1 ORDER BY id LIMIT 1)
          AND d.outcome IN ('delivered', 'partial')
          AND q.item IN (SELECT item FROM fertilizer_batches WHERE category = 'Beneficiary')`,
      [SECOND_FACTORY_NAME],
    );
    if (delivered.rows[0].n === 0) {
      expect(r.totals.deliveredKg).toBe(0);
      expect(r.noDistribution).toBe(true);
    }
  });

  it('a registered batch keeps its starting kg once: here and in the Expense report', async () => {
    const before = await report('officer', `kind=fertilizer&${JAN_2001}`);
    expect(before.receipts).toEqual([]);
    const expensesBefore = (
      await as('officer', 'get', `/reports/expenses?${JAN_2001}`).expect(200)
    ).body as { stock: { uncosted: number } };
    expect(expensesBefore.stock.uncosted).toBe(0);

    const created = (
      await as('officer', 'post', '/fertilizer/batches', {
        item: 'Urea Fertilizer',
        category: 'Fertilizer',
        quantityKg: 640,
        unit: 'kg',
        receivedDate: '2001-01-15',
        expiryDate: '2030-01-01',
        lotNumber: LOT,
      }).expect(201)
    ).body as { id: string };

    const moves = await db.query<{ type: string; quantity_kg: string }>(
      `SELECT m.type, m.quantity_kg FROM stock_movements m
         JOIN fertilizer_batches b ON b.id = m.batch_id WHERE b.lot_number = $1`,
      [LOT],
    );
    expect(moves.rows).toEqual([{ type: 'Incoming', quantity_kg: '640.00' }]);

    const after = await report('officer', `kind=fertilizer&${JAN_2001}`);
    expect(after.receipts).toEqual([
      expect.objectContaining({
        batchRef: created.id,
        kg: 640,
        source: 'movement',
      }),
    ]);
    expect(after.totals.suppliedKg).toBe(640);

    // the Expense report: one uncosted stock-in, not two
    const expenses = (
      await as('officer', 'get', `/reports/expenses?${JAN_2001}`).expect(200)
    ).body as { stock: { uncosted: number; uncostedKg: number } };
    expect(expenses.stock).toEqual({ uncosted: 1, uncostedKg: 640 });

    // factory B sees none of it
    const b = await report('staffB', `kind=fertilizer&${JAN_2001}`);
    expect(b.receipts).toEqual([]);
  });

  it("factory B never sees factory A's batches, requests or estates", async () => {
    const a = await report('officer', `kind=fertilizer&${allTime}`);
    const b = await report('staffB', `kind=fertilizer&${allTime}`);
    const aRefs = new Set(a.receipts.map((r) => r.batchRef));
    expect(b.receipts.filter((r) => aRefs.has(r.batchRef))).toEqual([]);
    const aEstates = new Set(a.options.estates.map((e) => e.id));
    expect(b.options.estates.filter((e) => aEstates.has(e.id))).toEqual([]);
    const ownRequests = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM fertilizer_requests r
         JOIN factories f ON f.id = r.factory_id
        WHERE f.name = $1`,
      [SECOND_FACTORY_NAME],
    );
    expect(b.totals.requests).toBeLessThanOrEqual(ownRequests.rows[0].n);
  });

  it('a Manager (view on Fertilizer and Reports) can open it', async () => {
    await as('manager', 'get', `/reports/supply?kind=beneficiary`).expect(200);
  });
});
