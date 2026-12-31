/**
 * Payroll Generate and Process on a real database: a period not written like "November 2026"
 * answers 400 with a clear message (it used to end in a 500 inside the date maths) and changes
 * nothing; a well-written period still gets past the check.
 *
 * Runs with the cross-factory suite: a LOCAL database with `migration:run`, `seed` and
 * `seed:second-factory`, and DATABASE_URL set explicitly. It writes nothing on success.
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
  assertLocalDatabaseUrl,
  assertLocalServer,
} from '../src/local-db-guard';

jest.setTimeout(120_000);

// factory A: the Officer generates (payroll edit), the Administrator processes (payroll approve)
const OFFICER_PHONE = '0771234568';
const ADMIN_PHONE = '0771234567';
const MESSAGE = 'period must be a month and year, like "November 2026".';
const WRONG = ['2026-11', 'Nov 2026', 'november 2026', 'November 2026 ', ''];

const noLimit: ThrottlerStorage = {
  increment: () =>
    Promise.resolve({
      totalHits: 1,
      timeToExpire: 60,
      isBlocked: false,
      timeToBlockExpire: 0,
    }),
};

describe('payroll period format (Generate and Process)', () => {
  let app: INestApplication<App>;
  let db: Client;
  const tokens = { officer: '', admin: '' };

  const post = (who: keyof typeof tokens, url: string, body: object) =>
    request(app.getHttpServer())
      .post(url)
      .set('Authorization', `Bearer ${tokens[who]}`)
      .send(body);

  /** Every payroll row and advance recovery, so "nothing changed" can be checked. */
  const snapshot = async () => ({
    payroll: (
      await db.query<{ id: string; period: string; status: string }>(
        `SELECT id, period, status FROM payroll_runs ORDER BY id`,
      )
    ).rows,
    recoveries: Number(
      (
        await db.query<{ n: string }>(
          `SELECT count(*) AS n FROM advance_recoveries`,
        )
      ).rows[0].n,
    ),
  });

  beforeAll(async () => {
    assertLocalDatabaseUrl(process.env.DATABASE_URL);
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    await assertLocalServer(db);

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

    const signIn = async (phone: string) =>
      (
        (
          await request(app.getHttpServer())
            .post('/auth/login')
            .send({ phone, password: readDevPassword() })
            .expect(201)
        ).body as { accessToken: string }
      ).accessToken;
    tokens.officer = await signIn(OFFICER_PHONE);
    tokens.admin = await signIn(ADMIN_PHONE);
  });

  afterAll(async () => {
    await app?.close();
    await db?.end();
  });

  it.each(WRONG)(
    'Generate with %p answers 400 with the clear message and writes nothing',
    async (period) => {
      const before = await snapshot();
      const res = await post('officer', '/employees/payroll/generate', {
        period,
      });
      expect(res.status).toBe(400);
      expect((res.body as { message: string[] }).message).toContain(MESSAGE);
      expect(await snapshot()).toEqual(before);
    },
  );

  it.each(WRONG)(
    'Process with %p answers 400 with the clear message and processes nothing',
    async (period) => {
      const before = await snapshot();
      const res = await post('admin', '/employees/payroll/process', {
        period,
      });
      expect(res.status).toBe(400);
      expect((res.body as { message: string[] }).message).toContain(MESSAGE);
      expect(await snapshot()).toEqual(before);
    },
  );

  it('a well-written period gets past the check (Process of a month with nothing pending is a 409, not a 400)', async () => {
    const before = await snapshot();
    const res = await post('admin', '/employees/payroll/process', {
      period: 'January 2098',
    });
    expect(res.status).toBe(409);
    expect(await snapshot()).toEqual(before);
  });
});
