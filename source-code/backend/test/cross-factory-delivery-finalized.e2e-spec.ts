/**
 * #175 on a real database: when a delivery's grading is final, each active Officer of its factory
 * gets one "Delivery finalized" notice in the portal inbox, with a link to the delivery. Nobody else
 * gets it, the other factory sees nothing, and a second sweep adds nothing.
 *
 * Runs with the cross-factory suite: a LOCAL database with `migration:run`, `seed` and
 * `seed:second-factory`, and DATABASE_URL set explicitly. The delivery this test adds has the id
 * E2E-FIN-1; it and everything written for it are removed before and after, so a rerun starts the same.
 */
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { Client } from 'pg';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { GradingNotificationService } from '../src/collections/grading-notification.service';
import { readDevPassword } from '../src/demo/dev-password';
import { SECOND_FACTORY_USERS } from '../src/demo/seed-second-factory';
import {
  assertLocalDatabaseUrl,
  assertLocalServer,
} from '../src/local-db-guard';
import { colomboToday } from '../src/plucking/plucking-dates';

jest.setTimeout(120_000);

const ID = 'E2E-FIN-1';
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

type Who = 'officer' | 'manager' | 'managerB';
interface InboxPage {
  items: {
    type: string;
    title: string;
    ref: { type: string; key: string } | null;
  }[];
}

describe('"Delivery finalized" to the Officers (#175)', () => {
  let app: INestApplication<App>;
  let db: Client;
  let sweep: () => Promise<number>;
  const tokens = {} as Record<Who, string>;

  const as = (
    who: Who,
    method: 'get' | 'post' | 'put',
    url: string,
    body?: object,
  ) =>
    request(app.getHttpServer())
      [method](url)
      .set('Authorization', `Bearer ${tokens[who]}`)
      .send(body);

  const cleanUp = async () => {
    await db.query(
      `DELETE FROM notifications WHERE dedupe_key LIKE 'delivery-finalized:E2E-FIN-%'
          OR dedupe_key LIKE 'graded:E2E-FIN-%'`,
    );
    await db.query(
      `DELETE FROM grading_notifications WHERE delivery_id LIKE 'E2E-FIN-%'`,
    );
    await db.query(
      `DELETE FROM delivery_grade_revisions WHERE delivery_id LIKE 'E2E-FIN-%'`,
    );
    await db.query(
      `DELETE FROM delivery_grade_lines WHERE delivery_id LIKE 'E2E-FIN-%'`,
    );
    await db.query(
      `DELETE FROM tea_collection_records WHERE id LIKE 'E2E-FIN-%'`,
    );
  };

  /** Who was told about this delivery, from the database. */
  const told = async () =>
    (
      await db.query<{ user_id: number; factory_id: number; type: string }>(
        `SELECT user_id, factory_id, type FROM notifications
          WHERE dedupe_key LIKE $1 ORDER BY user_id`,
        [`delivery-finalized:${ID}:%`],
      )
    ).rows;

  beforeAll(async () => {
    assertLocalDatabaseUrl(process.env.DATABASE_URL);
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    await assertLocalServer(db);
    await cleanUp();

    // a collected, not yet graded delivery of factory 1
    await db.query(
      `INSERT INTO tea_collection_records
         (id, estate_id, estate_ref, estate_name, route_id, route_name, weight_kg, status,
          collection_date, factory_id)
       SELECT $1, e.id, '', e.name, e.route_id, r.name, 120, 'collected', $2, 1
         FROM estates e JOIN routes r ON r.id = e.route_id
        WHERE r.factory_id = 1 ORDER BY e.id LIMIT 1`,
      [ID, colomboToday()],
    );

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
    const service = app.get(GradingNotificationService);
    sweep = () => service.sweep();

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
    tokens.managerB = await signIn(SECOND_FACTORY_USERS.manager.phone);
  });

  afterAll(async () => {
    await cleanUp().catch(() => undefined);
    await app?.close();
    await db?.end();
  });

  it('nobody is told while the grading can still be edited; Finalize tells each active Officer once', async () => {
    await as('officer', 'put', `/collections/${ID}/grade-lines`, {
      lines: [
        { grade: 'Super', weightKg: 70 },
        { grade: 'Normal', weightKg: 50 },
      ],
    }).expect(200);
    await sweep();
    expect(await told()).toEqual([]);

    await as('officer', 'post', `/collections/${ID}/finalize`).expect(201);
    await sweep();

    const officers = (
      await db.query<{ id: number }>(
        `SELECT u.id FROM users u JOIN factory_employees fe ON fe.user_id = u.id
          WHERE u.role = 'factory_officer' AND u.status = 'active' AND fe.factory_id = 1
          ORDER BY u.id`,
      )
    ).rows.map((r) => r.id);
    expect(officers.length).toBeGreaterThan(0);
    const rows = await told();
    expect(rows.map((r) => r.user_id)).toEqual(officers);
    expect(
      rows.every((r) => r.factory_id === 1 && r.type === 'delivery_graded'),
    ).toBe(true);

    // a second sweep adds nothing
    await sweep();
    expect(await told()).toHaveLength(officers.length);
  });

  it("shows in the Officer's inbox with a link to the delivery; the Manager and the other factory see nothing", async () => {
    const page = (await as('officer', 'get', '/notifications').expect(200))
      .body as InboxPage;
    expect(page.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'delivery_graded',
          title: expect.stringContaining(`Delivery finalized:`) as string,
          ref: { type: 'delivery', key: ID },
        }),
      ]),
    );
    for (const who of ['manager', 'managerB'] as const) {
      const other = (await as(who, 'get', '/notifications').expect(200))
        .body as InboxPage;
      expect(other.items.map((i) => i.ref?.key)).not.toContain(ID);
    }
  });
});
