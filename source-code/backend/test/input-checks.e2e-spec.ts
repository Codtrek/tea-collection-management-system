/**
 * Wrong input (bug hunt 31 Dec, PR B) on a real database: each wrong value is refused with a
 * clear 400 and its message, never a 500, and nothing is written (the row counts are the same
 * before and after). Old saved records still save when their date isn't changed.
 *
 * Runs with the cross-factory suite: a LOCAL database with `migration:run`, `seed` and
 * `seed:second-factory`, and DATABASE_URL set explicitly. The one expense it creates (to edit
 * it) carries MARK and is removed afterwards; the delivery it re-saves is put back as it was.
 */
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { Client } from 'pg';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { INPUT_LIMITS } from '../src/common/input-limits';
import { readDevPassword } from '../src/demo/dev-password';
import { formatEmployeeId } from '../src/employees/employee-map';
import { formatEstateId } from '../src/estates/estate-map';
import {
  assertLocalDatabaseUrl,
  assertLocalServer,
} from '../src/local-db-guard';
import { colomboToday } from '../src/plucking/plucking-dates';

jest.setTimeout(180_000);

const MARK = 'E2E input checks';
const ADMIN_PHONE = '0771234567';
const OFFICER_PHONE = '0771234568';
const MANAGER_PHONE = '0771234569';

const noLimit: ThrottlerStorage = {
  increment: () =>
    Promise.resolve({
      totalHits: 1,
      timeToExpire: 60,
      isBlocked: false,
      timeToBlockExpire: 0,
    }),
};

type Who = 'admin' | 'officer' | 'manager';
type Res = { status: number; body: Record<string, unknown> };

const plusDays = (date: string, n: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const text = (r: Res) => {
  const m = r.body.message;
  return Array.isArray(m) ? m.join(' ') : typeof m === 'string' ? m : '';
};

/** The tables a wrong value could have written to. */
const TABLES = [
  'tea_collection_records',
  'fertilizer_batches',
  'stock_movements',
  'fertilizer_charges',
  'expense_entries',
  'employee_attendance',
  'holidays',
  'salary_advances',
  'estate_advances',
  'pay_adjustments',
];

describe('wrong input is a clear 400 and writes nothing (bug hunt PR B)', () => {
  let app: INestApplication<App>;
  let db: Client;
  const tokens = {} as Record<Who, string>;
  const today = colomboToday();

  const one = async <T>(sql: string, params: unknown[] = []): Promise<T> =>
    (await db.query(sql, params)).rows[0] as T;
  const counts = async () =>
    Object.fromEntries(
      await Promise.all(
        TABLES.map(
          async (t) =>
            [
              t,
              Number(
                (
                  await one<{ n: string }>(
                    `SELECT count(*)::text AS n FROM ${t}`,
                  )
                ).n,
              ),
            ] as const,
        ),
      ),
    );
  const send = async (
    who: Who,
    method: 'post' | 'put' | 'patch' | 'get',
    url: string,
    body?: object,
  ): Promise<Res> => {
    const r = request(app.getHttpServer())
      [method](url)
      .set('Authorization', `Bearer ${tokens[who]}`);
    const res = body ? await r.send(body) : await r;
    return { status: res.status, body: res.body as Record<string, unknown> };
  };

  /** Sends a wrong value: 400 with `message`, and no table changed. */
  const refused = async (
    who: Who,
    method: 'post' | 'put' | 'patch' | 'get',
    url: string,
    body: object | undefined,
    message: string,
  ) => {
    const before = await counts();
    const res = await send(who, method, url, body);
    // status and message together, so a failure shows both
    expect({ status: res.status, message: text(res) }).toEqual({
      status: 400,
      message: expect.stringContaining(message) as unknown,
    });
    expect(await counts()).toEqual(before);
  };

  const cleanUp = async () => {
    await db.query(`DELETE FROM expense_entries WHERE description = $1`, [
      MARK,
    ]);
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
    tokens.admin = await signIn(ADMIN_PHONE);
    tokens.officer = await signIn(OFFICER_PHONE);
    tokens.manager = await signIn(MANAGER_PHONE);
  });

  afterAll(async () => {
    await cleanUp().catch(() => undefined);
    await app?.close();
    await db?.end();
  });

  it('the portal reads the same limits, with the factory’s effective advance limits', async () => {
    const res = await send('officer', 'get', '/settings/input-limits');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      weightKg: INPUT_LIMITS.weightKg,
      stockKg: INPUT_LIMITS.stockKg,
      advanceRs: INPUT_LIMITS.advanceRs,
      earliestDate: '2000-01-01',
    });
    const eff = res.body.effective as Record<string, number>;
    expect(eff.salaryAdvanceRs).toBeLessThanOrEqual(INPUT_LIMITS.advanceRs);
    expect(eff.estateAdvanceRs).toBeLessThanOrEqual(INPUT_LIMITS.advanceRs);
  });

  describe('#5, #6, #8, #17 exception entry', () => {
    let estateId: number;
    beforeAll(async () => {
      estateId = (
        await one<{ id: number }>(
          `SELECT e.id FROM estates e
             JOIN estate_factory_memberships m ON m.estate_id = e.id
            WHERE m.factory_id = 1 AND m.status = 'approved' AND e.status = 'active'
            ORDER BY e.id LIMIT 1`,
        )
      ).id;
    });
    const entry = (patch: object) => ({
      estateId,
      reportedWeight: 10,
      date: plusDays(today, -1),
      reason: MARK,
      ...patch,
    });
    it.each([
      [{ date: '2026-02-31' }, 'Date must be a real date'],
      [{ date: '9999-12-31' }, "Date can't be in the future"],
      [{ date: plusDays(today, 1) }, "Date can't be in the future"],
      [{ date: '1900-01-01' }, "Date can't be before 1 Jan 2000"],
      [{ reportedWeight: 100_000_000 }, 'Weight can be at most 10,000 kg'],
      [{ reason: '   ' }, "Reason can't be empty or only spaces"],
    ])('%j → 400', async (patch, message) => {
      await refused('officer', 'post', '/collections', entry(patch), message);
    });
  });

  describe('#5–8, #17 fertilizer batch', () => {
    const batch = (patch: object) => ({
      item: MARK,
      category: 'Fertilizer',
      quantityKg: 10,
      unit: 'kg',
      receivedDate: today,
      expiryDate: plusDays(today, 365),
      ...patch,
    });
    it.each([
      [{ receivedDate: '2026-02-31' }, 'Received date must be a real date'],
      [{ receivedDate: '2030-01-01' }, "Received date can't be in the future"],
      [{ receivedDate: '1900-01-01' }, "can't be before 1 Jan 2000"],
      [{ expiryDate: '2026-02-30' }, 'Expiry date must be a real date'],
      [
        { expiryDate: plusDays(today, -1) },
        'Expiry date must be after the date the batch was received',
      ],
      [{ quantityKg: 1e9 }, 'Quantity can be at most 1,000,000 kg'],
      [{ location: 'x'.repeat(5000) }, 'Storage location can be at most 100'],
      [{ item: 'x'.repeat(101) }, 'Item can be at most 100 characters'],
      [{ item: '   ' }, "Item can't be empty or only spaces"],
    ])('%j → 400', async (patch, message) => {
      await refused(
        'officer',
        'post',
        '/fertilizer/batches',
        batch(patch),
        message,
      );
    });
  });

  describe('#5, #6, #8 stock movement', () => {
    const incoming = (patch: object) => ({
      type: 'Incoming',
      quantityKg: 10,
      date: today,
      item: MARK,
      unit: 'kg',
      unitCost: 100,
      expiryDate: plusDays(today, 365),
      ...patch,
    });
    it.each([
      [{ date: '2030-01-01' }, "Date can't be in the future"],
      [{ date: '2026-02-31' }, 'Date must be a real date'],
      [{ quantityKg: 1e9 }, 'Quantity can be at most 1,000,000 kg'],
      [{ unitCost: 1e12 }, 'Unit cost can be at most Rs 100,000'],
      [
        { expiryDate: today },
        'Expiry date must be after the date the batch was received',
      ],
    ])('incoming %j → 400', async (patch, message) => {
      await refused(
        'officer',
        'post',
        '/fertilizer/movements',
        incoming(patch),
        message,
      );
    });

    it('a stock-out charge bigger than its column → 400 before anything is looked up', async () => {
      await refused(
        'officer',
        'post',
        '/fertilizer/movements',
        {
          type: 'Outgoing',
          batchId: 'FB-0001',
          quantityKg: 1000,
          date: today,
          destination: MARK,
          ratePerKg: 100_000,
        },
        'The charge (rate × quantity) can be at most Rs 99,999,999.99',
      );
    });
  });

  describe('#5, #6, #8, #17 expenses', () => {
    let categoryId: number;
    beforeAll(async () => {
      categoryId = (
        await one<{ id: number }>(
          `SELECT id FROM expense_categories WHERE factory_id = 1 AND active ORDER BY id LIMIT 1`,
        )
      ).id;
    });
    const expense = (patch: object) => ({
      categoryId,
      amount: 100,
      date: today,
      description: MARK,
      paidVia: 'cash',
      ...patch,
    });
    it.each([
      [{ date: '2026-02-31' }, 'Date must be a real date'],
      [{ date: '1900-01-01' }, "Date can't be before 1 Jan 2000"],
      [{ amount: 1e10 }, 'Amount can be at most Rs 100,000,000'],
      [{ amount: 0.5 }, 'Amount must be at least Rs 1'],
      [{ description: '   ' }, "Description can't be empty or only spaces"],
    ])('%j → 400', async (patch, message) => {
      await refused(
        'officer',
        'post',
        '/reports/expenses',
        expense(patch),
        message,
      );
    });

    it('an edit checks the date only when it changes', async () => {
      const made = await send(
        'officer',
        'post',
        '/reports/expenses',
        expense({}),
      );
      expect(made.status).toBe(201);
      const id = made.body.id as string;
      // the date unchanged (and the amount changed): saves
      const same = await send('officer', 'patch', `/reports/expenses/${id}`, {
        date: today,
        amount: 120,
      });
      expect(same.status).toBe(200);
      await refused(
        'officer',
        'patch',
        `/reports/expenses/${id}`,
        { date: '1999-12-31' },
        "Date can't be before 1 Jan 2000",
      );
    });
  });

  describe('#5, #8 attendance and holidays', () => {
    let employeeId: string;
    beforeAll(async () => {
      employeeId = formatEmployeeId(
        (
          await one<{ id: number }>(
            `SELECT id FROM employees WHERE factory_id = 1 AND status = 'Active' ORDER BY id LIMIT 1`,
          )
        ).id,
      );
    });
    it.each([
      ['2026-02-31', 'Date must be a real date'],
      ['1900-01-01', "Date can't be before 1 Jan 2000"],
    ])('attendance on %s → 400', async (date, message) => {
      await refused(
        'officer',
        'post',
        '/employees/attendance',
        { date, reason: MARK, records: [{ employeeId, status: 'Present' }] },
        message,
      );
    });

    it('#19 the same day saved twice at once: never a 500, the other gets a clear 409', async () => {
      // an office employee with nothing marked today (no dispatch side effects)
      const { id } = await one<{ id: number }>(
        `SELECT e.id FROM employees e
          WHERE e.factory_id = 1 AND e.status = 'Active' AND e.role <> 'Collection Agent'
            AND NOT EXISTS (SELECT 1 FROM employee_attendance a WHERE a.employee_id = e.id AND a.date = $1)
          ORDER BY e.id DESC LIMIT 1`,
        [today],
      );
      const body = {
        date: today,
        records: [{ employeeId: formatEmployeeId(id), status: 'Present' }],
      };
      try {
        const results = await Promise.all([
          send('officer', 'post', '/employees/attendance', body),
          send('officer', 'post', '/employees/attendance', body),
        ]);
        const got = results.map((r) => `${r.status} ${text(r)}`);
        expect(results.every((r) => r.status === 201 || r.status === 409)).toBe(
          true,
        );
        expect(results.some((r) => r.status === 201)).toBe(true);
        for (const r of results.filter((x) => x.status === 409)) {
          expect(text(r)).toContain('was just saved by someone else');
        }
        expect(got.length).toBe(2);
        const rows = await one<{ n: string }>(
          `SELECT count(*)::text AS n FROM employee_attendance WHERE employee_id = $1 AND date = $2`,
          [id, today],
        );
        expect(rows.n).toBe('1');
      } finally {
        await db.query(
          `DELETE FROM employee_attendance WHERE employee_id = $1 AND date = $2`,
          [id, today],
        );
      }
    });

    it('a holiday on a day that does not exist → 400', async () => {
      await refused(
        'admin',
        'post',
        '/holidays',
        { date: '2027-02-30', name: MARK, type: 'public' },
        'Date must be a real date',
      );
    });
  });

  describe('#8, #17, #18 advances', () => {
    let employeeId: string;
    let estateId: string;
    beforeAll(async () => {
      employeeId = formatEmployeeId(
        (
          await one<{ id: number }>(
            `SELECT e.id FROM employees e
              WHERE e.factory_id = 1 AND e.status = 'Active'
                AND NOT EXISTS (SELECT 1 FROM salary_advances a WHERE a.employee_id = e.id)
              ORDER BY e.id LIMIT 1`,
          )
        ).id,
      );
      estateId = formatEstateId(
        (
          await one<{ id: number }>(
            `SELECT e.id FROM estates e
             JOIN estate_factory_memberships m ON m.estate_id = e.id
            WHERE m.factory_id = 1 AND m.status = 'approved' AND e.status = 'active'
            ORDER BY e.id LIMIT 1`,
          )
        ).id,
      );
    });
    const salary = (patch: object) => ({
      employeeId,
      amount: 1000,
      reason: MARK,
      repayment: 'single',
      ...patch,
    });
    it.each([
      [{ amount: 0.001 }, 'Amount can have at most 2 decimals'],
      [{ amount: 1e9 }, 'Amount can be at most Rs 10,000,000'],
      [{ reason: '   ' }, "Reason can't be empty or only spaces"],
      [
        { startMonth: '1900-01' },
        'can’t start in a month that has already passed',
      ],
    ])('salary advance %j → 400', async (patch, message) => {
      await refused(
        'officer',
        'post',
        '/employees/advances',
        salary(patch),
        message,
      );
    });

    it.each([
      [{ amount: 0.001 }, 'Amount can have at most 2 decimals'],
      [{ amount: 0.5 }, 'Amount must be at least Rs 1'],
      [{ reason: '   ' }, "Reason can't be empty or only spaces"],
    ])('estate advance %j → 400', async (patch, message) => {
      await refused(
        'officer',
        'post',
        '/estates/advances',
        { estateId, amount: 1000, reason: MARK, ...patch },
        message,
      );
    });
  });

  describe('#9 pay change: at most 100% in one change, in the preview too', () => {
    const change = (patch: object) => ({
      scope: 'all',
      direction: 'increase',
      kind: 'percent',
      amount: 10,
      rounding: 0,
      effectiveDate: plusDays(today, 45),
      ...patch,
    });
    it.each([
      ['preview', '/employees/pay-adjustments/preview'],
      ['prepare', '/employees/pay-adjustments'],
    ])('+5,000%% (%s) → 400', async (_what, url) => {
      await refused(
        'manager',
        'post',
        url,
        change({ amount: 5000, reason: MARK }),
        'A pay change can be at most 100% in one change',
      );
    });

    it('a 13-digit percentage in the preview → 400', async () => {
      await refused(
        'manager',
        'post',
        '/employees/pay-adjustments/preview',
        change({ amount: 1234567890123 }),
        'A pay change can be at most 100% in one change',
      );
    });

    it('a Rs change bigger than a rate blocks that employee in the preview', async () => {
      const res = await send(
        'manager',
        'post',
        '/employees/pay-adjustments/preview',
        change({ kind: 'amount', amount: 100_000 }),
      );
      expect(res.status).toBe(201);
      const lines = res.body.lines as { blocked: string | null }[];
      expect(lines.length).toBeGreaterThan(0);
      expect(
        lines.every(
          (l) =>
            l.blocked === null ||
            /more than 100%|No pay rate/.test(l.blocked ?? ''),
        ),
      ).toBe(true);
      expect(lines.some((l) => /more than 100%/.test(l.blocked ?? ''))).toBe(
        true,
      );
    });
  });

  describe('#20 collection report', () => {
    it.each([
      ['from=2026-02-31&to=2026-03-05', 'from must be a real date'],
      ['from=2026-03-01&to=2026-04-31', 'to must be a real date'],
    ])('%s → 400', async (query, message) => {
      await refused(
        'admin',
        'get',
        `/reports/collection?${query}`,
        undefined,
        message,
      );
    });
  });

  describe('old records', () => {
    it.each(['AE(-2026-12345', 'හ(-2026-04821'])(
      'a reference made before the letters-and-digits rule (%s) still opens and lists',
      async (oldId) => {
        const cols = (
          await db.query<{ column_name: string }>(
            `SELECT column_name FROM information_schema.columns
              WHERE table_name = 'tea_collection_records' AND column_name <> 'id'
                AND is_generated = 'NEVER'
              ORDER BY ordinal_position`,
          )
        ).rows
          .map((c) => `"${c.column_name}"`)
          .join(', ');
        const src = await one<{ id: string }>(
          `SELECT id FROM tea_collection_records WHERE factory_id = 1 ORDER BY id LIMIT 1`,
        );
        await db.query(
          `INSERT INTO tea_collection_records (id, ${cols})
           SELECT $1, ${cols} FROM tea_collection_records WHERE id = $2`,
          [oldId, src.id],
        );
        try {
          const opened = await send(
            'officer',
            'get',
            `/collections/${encodeURIComponent(oldId)}`,
          );
          expect({ status: opened.status, id: opened.body.id }).toEqual({
            status: 200,
            id: oldId,
          });
          const list = await request(app.getHttpServer())
            .get('/collections')
            .set('Authorization', `Bearer ${tokens.officer}`);
          expect(list.status).toBe(200);
          expect((list.body as { id: string }[]).map((r) => r.id)).toContain(
            oldId,
          );
        } finally {
          await db.query(`DELETE FROM tea_collection_records WHERE id = $1`, [
            oldId,
          ]);
        }
      },
    );

    it('a delivery edited without changing its date still saves; a changed impossible date is refused', async () => {
      const rec = await one<{
        id: string;
        weight_kg: string;
        date: string;
        last_updated_by: string | null;
        last_updated_on: Date | null;
      }>(
        `SELECT id, weight_kg, to_char(collection_date, 'YYYY-MM-DD') AS date,
                last_updated_by, last_updated_on
           FROM tea_collection_records
          WHERE factory_id = 1 AND status <> 'confirmed'
          ORDER BY collection_date LIMIT 1`,
      );
      try {
        const same = await send('officer', 'put', `/collections/${rec.id}`, {
          weightKg: Number(rec.weight_kg),
          date: rec.date,
        });
        expect(same.status).toBe(200);
        await refused(
          'officer',
          'put',
          `/collections/${rec.id}`,
          { weightKg: Number(rec.weight_kg), date: '1900-01-01' },
          "Date can't be before 1 Jan 2000",
        );
      } finally {
        await db.query(
          `UPDATE tea_collection_records SET last_updated_by = $2, last_updated_on = $3 WHERE id = $1`,
          [rec.id, rec.last_updated_by, rec.last_updated_on],
        );
      }
    });
  });
});
