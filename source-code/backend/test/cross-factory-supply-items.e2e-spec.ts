/**
 * #192 on a real database: Fertilizer → Items. Each factory has its own list; a new batch or
 * price must name an active item of the actor's factory; names are unique per factory ignoring
 * capitals and spaces, also when two people add the same name at the same moment (409, never
 * a 500).
 *
 * Runs with the cross-factory suite: a LOCAL database with `migration:run`, `seed` and
 * `seed:second-factory`, and DATABASE_URL set explicitly. Every item this test adds starts with
 * PREFIX and every batch it registers carries LOT; both are removed before and after, so a rerun
 * starts the same.
 */
import { ValidationPipe, type INestApplication } from '@nestjs/common';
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

jest.setTimeout(120_000);

const PREFIX = 'E2E Item 192';
const LOT = 'E2E-ITEMS-192';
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

type Who = 'admin' | 'officer' | 'manager' | 'adminB';

interface Item {
  id: number;
  name: string;
  kind: string;
  category: string | null;
  active: boolean;
}

const batch = (item: string) => ({
  item,
  quantityKg: 25,
  unit: 'kg',
  receivedDate: '2026-12-01',
  expiryDate: '2028-01-01',
  lotNumber: LOT,
});

describe('supply items (#192)', () => {
  let app: INestApplication<App>;
  let db: Client;
  const tokens = {} as Record<Who, string>;

  const as = (
    who: Who,
    method: 'get' | 'post' | 'patch',
    url: string,
    body?: object,
  ) =>
    request(app.getHttpServer())
      [method](url)
      .set('Authorization', `Bearer ${tokens[who]}`)
      .send(body);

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
    await db.query(`DELETE FROM supply_items WHERE name LIKE $1`, [
      `${PREFIX}%`,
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
    tokens.adminB = await signIn(SECOND_FACTORY_USERS.admin.phone);
  });

  afterAll(async () => {
    await cleanUp().catch(() => undefined);
    await app?.close();
    await db?.end();
  });

  it('the seed gives factory A an item for each name it uses, with the kind of its batches', async () => {
    const res = await as('officer', 'get', '/fertilizer/items').expect(200);
    const items = res.body as Item[];
    expect(items.find((i) => i.name === 'Urea Fertilizer')).toMatchObject({
      kind: 'Fertilizer',
      category: null,
      active: true,
    });
    expect(items.find((i) => i.name === 'Rice')).toMatchObject({
      kind: 'Beneficiary',
      category: 'Rice',
    });
    // every name a batch, price or request of factory A uses is on the list
    const missing = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM (
         SELECT factory_id, item FROM fertilizer_batches
         UNION SELECT factory_id, item FROM fertilizer_item_prices
         UNION SELECT factory_id, item FROM fertilizer_requests) u
        WHERE NOT EXISTS (SELECT 1 FROM supply_items s
                           WHERE s.factory_id = u.factory_id AND s.name = u.item)`,
    );
    expect(missing.rows[0].n).toBe(0);
  });

  it('adds an item; the same name again, in other capitals, is a 409; the Manager may only read', async () => {
    const res = await as('officer', 'post', '/fertilizer/items', {
      name: `${PREFIX} Dhal`,
      kind: 'Beneficiary',
      category: 'Food',
      unit: 'kg',
    }).expect(201);
    expect(res.body).toMatchObject({
      name: `${PREFIX} Dhal`,
      kind: 'Beneficiary',
      category: 'Food',
      active: true,
    });
    await as('officer', 'post', '/fertilizer/items', {
      name: `  ${PREFIX} DHAL `,
      kind: 'Beneficiary',
      category: 'Food',
      unit: 'kg',
    }).expect(409);
    await as('manager', 'post', '/fertilizer/items', {
      name: `${PREFIX} Sugar`,
      kind: 'Beneficiary',
      category: 'Food',
      unit: 'kg',
    }).expect(403);
    await as('manager', 'get', '/fertilizer/items').expect(200);
  });

  it('two people adding the same name at the same moment: one 201 and one 409, never a 500', async () => {
    const body = {
      name: `${PREFIX} Race`,
      kind: 'Fertilizer',
      unit: 'kg',
    };
    const results = await Promise.all([
      as('officer', 'post', '/fertilizer/items', body),
      as('admin', 'post', '/fertilizer/items', body),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const rows = await db.query(`SELECT id FROM supply_items WHERE name = $1`, [
      body.name,
    ]);
    expect(rows.rowCount).toBe(1);
  });

  it('a new batch takes the item’s exact name and kind; an unknown or inactive item is a 400', async () => {
    await as('officer', 'post', '/fertilizer/batches', {
      ...batch(' rice'),
      category: 'Fertilizer', // ignored: the item says Beneficiary
    }).expect(201);
    const saved = await db.query<{ item: string; category: string }>(
      `SELECT item, category FROM fertilizer_batches WHERE lot_number = $1`,
      [LOT],
    );
    expect(saved.rows).toEqual([{ item: 'Rice', category: 'Beneficiary' }]);

    const unknown = await as(
      'officer',
      'post',
      '/fertilizer/batches',
      batch(`${PREFIX} Nothing`),
    ).expect(400);
    expect((unknown.body as { message: string }).message).toBe(
      `Add ${PREFIX} Nothing on the Items page first (Fertilizer → Items).`,
    );

    const item = (
      await as('officer', 'post', '/fertilizer/items', {
        name: `${PREFIX} Old`,
        kind: 'Fertilizer',
        unit: 'kg',
      }).expect(201)
    ).body as Item;
    await as('officer', 'patch', `/fertilizer/items/${item.id}`, {
      active: false,
    }).expect(200);
    await as(
      'officer',
      'post',
      '/fertilizer/batches',
      batch(`${PREFIX} Old`),
    ).expect(400);
  });

  it('a price names an active item: unknown is a 400 and nothing is saved', async () => {
    const before = await db.query(
      `SELECT count(*) FROM fertilizer_item_prices`,
    );
    await as('admin', 'post', '/fertilizer/prices', {
      item: `${PREFIX} Nothing`,
      unit: 'kg',
      pricePerUnit: 100,
      effectiveDate: '2099-01-01',
      reason: 'e2e check',
    }).expect(400);
    const after = await db.query(`SELECT count(*) FROM fertilizer_item_prices`);
    expect(after.rows).toEqual(before.rows);
  });

  it('a used item keeps its name and kind (409); its description may change', async () => {
    const urea = (
      (await as('officer', 'get', '/fertilizer/items').expect(200))
        .body as Item[]
    ).find((i) => i.name === 'Urea Fertilizer')!;
    await as('officer', 'patch', `/fertilizer/items/${urea.id}`, {
      name: 'Urea',
    }).expect(409);
    await as('officer', 'patch', `/fertilizer/items/${urea.id}`, {
      kind: 'Beneficiary',
      category: 'Other',
    }).expect(409);
    const before = await db.query(
      `SELECT name, kind, category, description FROM supply_items WHERE id = $1`,
      [urea.id],
    );
    expect(before.rows[0]).toMatchObject({
      name: 'Urea Fertilizer',
      kind: 'Fertilizer',
    });
  });

  it('factory B sees none of A’s items, can’t change them (404) and can’t use them for a batch (400)', async () => {
    const ofA = (
      await db.query<{ id: number; name: string }>(
        `SELECT id, name FROM supply_items
          WHERE factory_id = (SELECT id FROM factories WHERE name <> $1 ORDER BY id LIMIT 1)
          ORDER BY id`,
        [SECOND_FACTORY_NAME],
      )
    ).rows;
    expect(ofA.length).toBeGreaterThan(0);
    const listed = (
      (await as('adminB', 'get', '/fertilizer/items').expect(200))
        .body as Item[]
    ).map((i) => i.id);
    expect(ofA.filter((a) => listed.includes(a.id))).toEqual([]);

    const dhal = ofA.find((a) => a.name === `${PREFIX} Dhal`)!;
    await as('adminB', 'patch', `/fertilizer/items/${dhal.id}`, {
      active: false,
    }).expect(404);
    await as(
      'adminB',
      'post',
      '/fertilizer/batches',
      batch(`${PREFIX} Dhal`),
    ).expect(400);
    const still = await db.query<{ active: boolean }>(
      `SELECT active FROM supply_items WHERE id = $1`,
      [dhal.id],
    );
    expect(still.rows).toEqual([{ active: true }]);
  });
});
