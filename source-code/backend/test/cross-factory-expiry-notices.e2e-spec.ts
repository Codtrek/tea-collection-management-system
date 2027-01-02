/**
 * #175 on a real database: a Manager's inbox notice for a fertilizer or beneficiary batch close
 * to expiry. One per batch per Manager of that batch's factory, written once (a second sweep adds
 * nothing), none for other roles or the other factory, and it shows in the Manager's inbox with a
 * link to the batch.
 *
 * Runs with the cross-factory suite: a LOCAL database with `migration:run`, `seed` and
 * `seed:second-factory`, and DATABASE_URL set explicitly. The batches this test registers carry
 * LOT as their lot number; they and every batch-expiry notice are removed before and after, so a
 * rerun starts the same.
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
import { ExpiryNoticeService } from '../src/fertilizer/expiry-notice.service';
import {
  assertLocalDatabaseUrl,
  assertLocalServer,
} from '../src/local-db-guard';
import { colomboToday } from '../src/plucking/plucking-dates';

jest.setTimeout(120_000);

const LOT = 'E2E-EXPIRY-175';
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

type Who = 'officer' | 'manager' | 'adminB' | 'managerB';

interface Row {
  user_id: number;
  factory_id: number;
  type: string;
  title: string;
  reference_type: string;
  reference_key: string;
  dedupe_key: string;
}

const plusDays = (date: string, n: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

describe('batch expiry notices (#175)', () => {
  let app: INestApplication<App>;
  let db: Client;
  let sweep: () => Promise<number>;
  const tokens = {} as Record<Who, string>;
  const today = colomboToday();

  const as = (who: Who, method: 'get' | 'post', url: string, body?: object) =>
    request(app.getHttpServer())
      [method](url)
      .set('Authorization', `Bearer ${tokens[who]}`)
      .send(body);

  /** factory B's item made for this spec (removed afterwards), or null if it was there */
  let itemB: number | null = null;

  const cleanUp = async () => {
    await db.query(
      `DELETE FROM notifications WHERE dedupe_key LIKE 'batch-expiry:%'`,
    );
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

  const noticesFor = async (batchId: number) =>
    (
      await db.query<Row>(
        `SELECT user_id, factory_id, type, title, reference_type, reference_key, dedupe_key
           FROM notifications WHERE dedupe_key LIKE $1 ORDER BY user_id`,
        [`batch-expiry:${batchId}:%`],
      )
    ).rows;

  /** The active Managers of the factory a user works at. */
  const managersOf = async (phone: string) =>
    (
      await db.query<{ id: number }>(
        `SELECT u.id FROM users u
           JOIN factory_employees fe ON fe.user_id = u.id
          WHERE u.role = 'factory_manager' AND u.status = 'active'
            AND fe.factory_id = (SELECT fe2.factory_id FROM factory_employees fe2
                                   JOIN users u2 ON u2.id = fe2.user_id WHERE u2.phone = $1)
          ORDER BY u.id`,
        [phone],
      )
    ).rows.map((r) => r.id);

  const register = async (who: Who, body: object) =>
    Number(
      (
        (
          await as(who, 'post', '/fertilizer/batches', {
            category: 'Fertilizer',
            unit: 'kg',
            receivedDate: today,
            lotNumber: LOT,
            ...body,
          }).expect(201)
        ).body as { id: string }
      ).id.replace('FB-', ''),
    );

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
    const service = app.get(ExpiryNoticeService);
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
    tokens.adminB = await signIn(SECOND_FACTORY_USERS.admin.phone);
    tokens.managerB = await signIn(SECOND_FACTORY_USERS.manager.phone);
    // #192: a batch names one of its factory's items; factory B starts with none
    const res = await as('adminB', 'post', '/fertilizer/items', {
      name: 'Urea Fertilizer',
      kind: 'Fertilizer',
      unit: 'kg',
    });
    if (res.status === 201) itemB = (res.body as { id: number }).id;
    else expect(res.status).toBe(409); // already there from an earlier run
  });

  afterAll(async () => {
    await cleanUp().catch(() => undefined);
    if (itemB !== null) {
      await db
        .query(`DELETE FROM supply_items WHERE id = $1`, [itemB])
        .catch(() => undefined);
    }
    await app?.close();
    await db?.end();
  });

  it('one notice per batch per Manager of its factory, once; never for far-off batches or other factories', async () => {
    const soonA = await register('officer', {
      item: 'Urea Fertilizer',
      quantityKg: 75,
      expiryDate: plusDays(today, 5),
    });
    const riceA = await register('officer', {
      item: 'Rice',
      category: 'Beneficiary',
      quantityKg: 40,
      expiryDate: plusDays(today, 20),
    });
    const farA = await register('officer', {
      item: 'Urea Fertilizer',
      quantityKg: 75,
      expiryDate: plusDays(today, 400),
    });
    const soonB = await register('adminB', {
      item: 'Urea Fertilizer',
      quantityKg: 30,
      expiryDate: plusDays(today, 3),
    });

    const managersA = await managersOf(OFFICER_PHONE);
    const managersB = await managersOf(SECOND_FACTORY_USERS.admin.phone);
    expect(managersA.length).toBeGreaterThan(0);
    expect(managersB.length).toBeGreaterThan(0);

    expect(await sweep()).toBeGreaterThan(0);

    const a = await noticesFor(soonA);
    expect(a.map((r) => r.user_id)).toEqual(managersA);
    const factoryA = a[0].factory_id;
    for (const r of a) {
      expect(r).toMatchObject({
        factory_id: factoryA,
        type: 'fertilizer_update',
        title: `Fertilizer batch expiring: Urea Fertilizer (FB-${String(soonA).padStart(4, '0')})`,
        reference_type: 'fertilizer_batch',
        reference_key: `FB-${String(soonA).padStart(4, '0')}`,
      });
    }
    const rice = await noticesFor(riceA);
    expect(rice.map((r) => r.user_id)).toEqual(managersA);
    expect(rice[0].title).toMatch(/^Beneficiary item expiring: Rice/);
    expect(await noticesFor(farA)).toEqual([]);

    const b = await noticesFor(soonB);
    expect(b.map((r) => r.user_id)).toEqual(managersB);
    expect(b.every((r) => r.factory_id !== factoryA)).toBe(true);

    // a second sweep (the next hour, or a second server) writes nothing
    expect(await sweep()).toBe(0);
    expect(await noticesFor(soonA)).toHaveLength(managersA.length);

    // only Managers: the officer of A got none
    const officer = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM notifications n JOIN users u ON u.id = n.user_id
        WHERE u.phone = $1 AND n.dedupe_key LIKE 'batch-expiry:%'`,
      [OFFICER_PHONE],
    );
    expect(officer.rows[0].n).toBe(0);
  });

  it("shows in the Manager's inbox with a link to the batch; the other factory's Manager sees only theirs", async () => {
    const ref = (
      await db.query<{ reference_key: string }>(
        `SELECT n.reference_key FROM notifications n JOIN users u ON u.id = n.user_id
          WHERE u.phone = $1 AND n.dedupe_key LIKE 'batch-expiry:%' LIMIT 1`,
        [MANAGER_PHONE],
      )
    ).rows[0].reference_key;
    const page = (await as('manager', 'get', '/notifications').expect(200))
      .body as {
      items: { type: string; ref: { type: string; key: string } | null }[];
    };
    expect(page.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'fertilizer_update',
          ref: { type: 'fertilizer_batch', key: ref },
        }),
      ]),
    );

    const pageB = (await as('managerB', 'get', '/notifications').expect(200))
      .body as { items: { ref: { key: string } | null }[] };
    expect(pageB.items.map((i) => i.ref?.key)).not.toContain(ref);
  });

  it('a corrected expiry date gets one new notice; an emptied batch gets none', async () => {
    const id = await register('officer', {
      item: 'Urea Fertilizer',
      quantityKg: 10,
      expiryDate: plusDays(today, 6),
    });
    await sweep();
    const before = await noticesFor(id);
    expect(before.length).toBeGreaterThan(0);

    await db.query(
      `UPDATE fertilizer_batches SET expiry_date = $2 WHERE id = $1`,
      [id, plusDays(today, 4)],
    );
    expect(await sweep()).toBe(before.length);
    expect(await noticesFor(id)).toHaveLength(before.length * 2);

    const empty = await register('officer', {
      item: 'Urea Fertilizer',
      quantityKg: 10,
      expiryDate: plusDays(today, 2),
    });
    await db.query(
      `UPDATE fertilizer_batches SET quantity_kg = 0 WHERE id = $1`,
      [empty],
    );
    expect(await sweep()).toBe(0);
    expect(await noticesFor(empty)).toEqual([]);
  });
});
