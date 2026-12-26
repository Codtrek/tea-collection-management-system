/**
 * #219/#220 on a real database: who can reach an estate's plucking records and reports, the
 * 7-day window, and the full submit → return → correct after 7 days → resubmit → review flow.
 *
 * Runs with the cross-factory suite (same name prefix, same CI job): a LOCAL database with
 * `migration:run`, `seed` and `seed:second-factory`, Redis, and DATABASE_URL set explicitly.
 * The seeded estate manager manages the seeded owner's estate; factory B's owner owns another.
 * Rows this test writes are tagged and removed at the start, so a rerun starts the same.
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
import { SECOND_FACTORY_USERS } from '../src/demo/seed-second-factory';
import {
  assertLocalDatabaseUrl,
  assertLocalServer,
} from '../src/local-db-guard';
import { addDays, colomboToday } from '../src/plucking/plucking-dates';

jest.setTimeout(120_000);

const TAG = 'plucking e2e (test row)';
const WORKER = 'Plucking E2E Worker';
/** The seed's estate owner and the manager of that owner's first estate. */
const OWNER_PHONE = '0788157139';
const MANAGER_PHONE = '0788157140';

const noLimit: ThrottlerStorage = {
  increment: () =>
    Promise.resolve({
      totalHits: 1,
      timeToExpire: 60,
      isBlocked: false,
      timeToBlockExpire: 0,
    }),
};

describe('plucking records and completion reports (#219/#220)', () => {
  let app: INestApplication<App>;
  let db: Client;
  let estateId: number;
  let otherEstateId: number;
  let tokens: Record<'owner' | 'manager' | 'ownerB' | 'staff', string>;
  const today = colomboToday();

  const as = (
    who: keyof typeof tokens,
    method: 'get' | 'post' | 'patch' | 'delete',
    url: string,
    body?: object,
  ) =>
    request(app.getHttpServer())
      [method](url)
      .set('Authorization', `Bearer ${tokens[who]}`)
      .send(body);

  const cleanUp = async () => {
    await db.query(
      `DELETE FROM plucking_report_events WHERE report_id IN
         (SELECT id FROM plucking_completion_reports WHERE notes = $1)`,
      [TAG],
    );
    await db.query(
      `DELETE FROM plucking_record_revisions WHERE record_id IN
         (SELECT id FROM daily_plucking_records WHERE notes = $1)`,
      [TAG],
    );
    await db.query(`DELETE FROM daily_plucking_records WHERE notes = $1`, [
      TAG,
    ]);
    await db.query(`DELETE FROM plucking_completion_reports WHERE notes = $1`, [
      TAG,
    ]);
    await db.query(
      `DELETE FROM plucking_employees WHERE employee_id IN
         (SELECT id FROM estate_employees WHERE name = $1)`,
      [WORKER],
    );
    await db.query(`DELETE FROM estate_employees WHERE name = $1`, [WORKER]);
  };

  beforeAll(async () => {
    assertLocalDatabaseUrl(process.env.DATABASE_URL);
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    await assertLocalServer(db);

    const m = await db.query<{ estate_id: number }>(
      `SELECT m.estate_id FROM tea_estate_managers m
         JOIN estate_employees e ON e.id = m.employee_id
         JOIN users u ON u.id = e.user_id
        WHERE u.phone = $1`,
      [MANAGER_PHONE],
    );
    estateId = m.rows[0].estate_id;
    const b = await db.query<{ id: number }>(
      `SELECT e.id FROM estates e
         JOIN tea_estate_owners o ON o.id = e.owner_id
         JOIN users u ON u.id = o.user_id
        WHERE u.phone = $1 ORDER BY e.id LIMIT 1`,
      [SECOND_FACTORY_USERS.owner.phone],
    );
    if (!b.rows[0]) throw new Error('Run `npm run seed:second-factory` first.');
    otherEstateId = b.rows[0].id;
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
    tokens = {
      owner: await signIn(OWNER_PHONE),
      manager: await signIn(MANAGER_PHONE),
      ownerB: await signIn(SECOND_FACTORY_USERS.owner.phone),
      staff: await signIn(SECOND_FACTORY_USERS.admin.phone),
    };
  });

  afterAll(async () => {
    await app?.close();
    await db?.end();
  });

  let workerId: number;
  let recordId: number;
  let todayReportId: number;

  it('the manager adds a plucker with no login, NIC or birth date, and weighs them today', async () => {
    const w = await as(
      'manager',
      'post',
      `/mobile/estates/${estateId}/workers`,
      {
        name: WORKER,
        contactNumber: '0771112223',
      },
    ).expect(201);
    workerId = (w.body as { id: number }).id;
    const row = await db.query<{ user_id: number | null; nic: string | null }>(
      `SELECT user_id, nic FROM estate_employees WHERE name = $1`,
      [WORKER],
    );
    expect(row.rows[0]).toEqual({ user_id: null, nic: null });

    const r = await as(
      'manager',
      'post',
      `/mobile/estates/${estateId}/plucking-records`,
      { workerId, weightKg: 12.5, notes: TAG },
    ).expect(201);
    recordId = (r.body as { id: number }).id;
    expect(r.body).toMatchObject({
      workerName: WORKER,
      date: today,
      weightKg: 12.5,
      editable: true,
      recordedBy: { role: 'manager' },
    });
  });

  it('the database still requires a login, NIC and birth date for a manager', async () => {
    await expect(
      db.query(
        `INSERT INTO estate_employees (user_id, estate_id, name, role)
         VALUES (NULL, $1, 'No identity manager', 'manager')`,
        [estateId],
      ),
    ).rejects.toThrow(/estate_employees_identity_check/);
  });

  it("only the estate's owner and manager see its records; others get 404 (staff 403)", async () => {
    const own = await as(
      'owner',
      'get',
      `/mobile/estates/${estateId}/plucking-records`,
    ).expect(200);
    expect(
      (own.body as { records: Array<{ id: number }> }).records.map((r) => r.id),
    ).toContain(recordId);

    await as(
      'ownerB',
      'get',
      `/mobile/estates/${estateId}/plucking-records`,
    ).expect(404);
    await as('ownerB', 'get', `/mobile/estates/${estateId}/workers`).expect(
      404,
    );
    await as(
      'ownerB',
      'patch',
      `/mobile/estates/${estateId}/plucking-records/${recordId}`,
      {
        weightKg: 1,
        reason: 'not mine',
      },
    ).expect(404);
    await as(
      'manager',
      'get',
      `/mobile/estates/${otherEstateId}/plucking-records`,
    ).expect(404);
    await as(
      'staff',
      'get',
      `/mobile/estates/${estateId}/plucking-records`,
    ).expect(403);
  });

  it('no record older than 7 days can be added', async () => {
    await as(
      'manager',
      'post',
      `/mobile/estates/${estateId}/plucking-records`,
      {
        workerId,
        weightKg: 5,
        date: addDays(today, -8),
        notes: TAG,
      },
    ).expect(409);
  });

  it('only the manager submits; submitting locks the day and notifies the owner', async () => {
    await as('owner', 'post', `/mobile/estates/${estateId}/plucking-reports`, {
      date: today,
      notes: TAG,
    }).expect(403);
    const s = await as(
      'manager',
      'post',
      `/mobile/estates/${estateId}/plucking-reports`,
      {
        date: today,
        notes: TAG,
      },
    ).expect(201);
    todayReportId = (s.body as { id: number }).id;
    expect(s.body).toMatchObject({
      status: 'submitted',
      recordCount: 1,
      totalKg: 12.5,
    });

    await as(
      'manager',
      'patch',
      `/mobile/estates/${estateId}/plucking-records/${recordId}`,
      {
        weightKg: 13,
        reason: 'late fix',
      },
    ).expect(409);
    await as(
      'manager',
      'post',
      `/mobile/estates/${estateId}/plucking-reports`,
      {
        date: today,
        notes: TAG,
      },
    ).expect(409);

    const inbox = await as('owner', 'get', '/mobile/notifications').expect(200);
    expect(
      (inbox.body as Array<{ type: string; estateId: number }>).some(
        (n) =>
          n.type === 'plucking_report_submitted' && n.estateId === estateId,
      ),
    ).toBe(true);
  });

  it("another owner can't see, return or review the report (404)", async () => {
    await as(
      'ownerB',
      'get',
      `/mobile/plucking-reports/${todayReportId}`,
    ).expect(404);
    await as(
      'ownerB',
      'post',
      `/mobile/plucking-reports/${todayReportId}/return`,
      {
        reason: 'not mine',
      },
    ).expect(404);
    await as(
      'ownerB',
      'post',
      `/mobile/plucking-reports/${todayReportId}/review`,
    ).expect(404);
    const list = await as('ownerB', 'get', '/mobile/plucking-reports').expect(
      200,
    );
    expect((list.body as Array<{ id: number }>).map((r) => r.id)).not.toContain(
      todayReportId,
    );
  });

  it('a returned report reopens its records even after 7 days, and goes through resubmit and review', async () => {
    // a day 30 days back, already submitted (written directly: the API refuses so old a record)
    const old = addDays(today, -30);
    const mgr = await db.query<{ id: number }>(
      `SELECT m.id FROM tea_estate_managers m JOIN estate_employees e ON e.id = m.employee_id
         JOIN users u ON u.id = e.user_id WHERE u.phone = $1`,
      [MANAGER_PHONE],
    );
    const mgrUser = await db.query<{ id: number }>(
      `SELECT id FROM users WHERE phone = $1`,
      [MANAGER_PHONE],
    );
    const rep = await db.query<{ id: number }>(
      `INSERT INTO plucking_completion_reports
         (manager_id, estate_id, report_date, total_weight, record_count, status, notes, submitted_by_user_id)
       VALUES ($1, $2, $3, 20, 1, 'submitted', $4, $5) RETURNING id`,
      [mgr.rows[0].id, estateId, old, TAG, mgrUser.rows[0].id],
    );
    const reportId = rep.rows[0].id;
    const rec = await db.query<{ id: number }>(
      `INSERT INTO daily_plucking_records
         (employee_id, manager_id, estate_id, date, weight_kg, notes, recorded_by_user_id, completion_report_id)
       VALUES ($1, $2, $3, $4, 20, $5, $6, $7) RETURNING id`,
      [
        workerId,
        mgr.rows[0].id,
        estateId,
        old,
        TAG,
        mgrUser.rows[0].id,
        reportId,
      ],
    );
    const oldRecord = rec.rows[0].id;

    await as(
      'manager',
      'patch',
      `/mobile/estates/${estateId}/plucking-records/${oldRecord}`,
      {
        weightKg: 18,
        reason: 'scale was off',
      },
    ).expect(409);
    await as('manager', 'post', `/mobile/plucking-reports/${reportId}/return`, {
      reason: 'not the owner',
    }).expect(403);
    await as(
      'owner',
      'post',
      `/mobile/plucking-reports/${reportId}/return`,
      {},
    ).expect(400);
    const ret = await as(
      'owner',
      'post',
      `/mobile/plucking-reports/${reportId}/return`,
      {
        reason: 'Worker 3 weighed twice',
      },
    ).expect(201);
    expect(ret.body).toMatchObject({
      status: 'returned',
      returnReason: 'Worker 3 weighed twice',
    });

    const mInbox = await as('manager', 'get', '/mobile/notifications').expect(
      200,
    );
    expect(
      (mInbox.body as Array<{ type: string }>).some(
        (n) => n.type === 'plucking_report_returned',
      ),
    ).toBe(true);

    await as(
      'manager',
      'patch',
      `/mobile/estates/${estateId}/plucking-records/${oldRecord}`,
      {
        weightKg: 18,
        reason: 'scale was off',
      },
    ).expect(200);
    await as(
      'owner',
      'post',
      `/mobile/plucking-reports/${reportId}/review`,
    ).expect(409);

    const re = await as(
      'manager',
      'post',
      `/mobile/estates/${estateId}/plucking-reports/${reportId}/resubmit`,
      {},
    ).expect(201);
    expect(re.body).toMatchObject({
      status: 'submitted',
      totalKg: 18,
      recordCount: 1,
    });

    await as(
      'manager',
      'patch',
      `/mobile/estates/${estateId}/plucking-records/${oldRecord}`,
      {
        weightKg: 17,
        reason: 'again',
      },
    ).expect(409);
    const rv = await as(
      'owner',
      'post',
      `/mobile/plucking-reports/${reportId}/review`,
    ).expect(201);
    expect(rv.body).toMatchObject({ status: 'reviewed' });

    const detail = await as(
      'manager',
      'get',
      `/mobile/plucking-reports/${reportId}`,
    ).expect(200);
    expect(
      (detail.body as { events: Array<{ action: string }> }).events.map(
        (e) => e.action,
      ),
    ).toEqual(['returned', 'resubmitted', 'reviewed']);
    const history = await as(
      'owner',
      'get',
      `/mobile/estates/${estateId}/plucking-records/${oldRecord}/history`,
    ).expect(200);
    expect(history.body).toEqual([
      expect.objectContaining({
        action: 'edit',
        oldWeightKg: 20,
        newWeightKg: 18,
        reason: 'scale was off',
      }),
    ]);
  });
});
