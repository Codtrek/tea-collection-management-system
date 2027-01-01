/**
 * #192 PR 2 / #172 on a real database, with two factories: beneficiary item requests through the
 * fertilizer order flow. A request must name an active item of the factory that receives it; the
 * estate app lists only its own factory's active items; a beneficiary item with no price is "No
 * charge": it is asked for, approved and delivered like fertilizer, and nothing is charged.
 *
 * Runs with the cross-factory suite: a LOCAL database with `migration:run`, `seed` and
 * `seed:second-factory`, and DATABASE_URL set explicitly. Every item this test adds starts with
 * PREFIX, its batches carry LOT, its requests carry TAG as their reason, and the route assignment
 * and the one-day schedule override it adds carry TAG too; all of it is removed before and after,
 * so a rerun starts the same.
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

const PREFIX = 'E2E Benef 192';
const LOT = 'E2E-BENEF-192';
const TAG = 'beneficiary requests e2e (test row)';
/** `created_by` of the route assignment and schedule override this test adds */
const BY = 'benef e2e 192';
const OWNER_PHONE = '0788157139';
const OFFICER_PHONE = '0771234568';
const DHAL = `${PREFIX} Dhal`; // factory B's, free
const LENTILS = `${PREFIX} Lentils`; // factory A's only

const noLimit: ThrottlerStorage = {
  increment: () =>
    Promise.resolve({
      totalHits: 1,
      timeToExpire: 60,
      isBlocked: false,
      timeToBlockExpire: 0,
    }),
};

type Who = 'owner' | 'officer' | 'ownerB' | 'officerB' | 'agentB';

interface Listed {
  item: string;
  kind: string;
  category: string | null;
  priceSet: boolean;
  noCharge: boolean;
  canOrder: boolean;
}

interface OwnerView {
  id: string;
  item: string;
  kind: string;
  noCharge: boolean;
  status: string;
  ratePerKg: number | null;
  estimatedRs: number | null;
  deliveryDate: string | null;
}

describe('beneficiary item requests, two factories (#192 PR 2)', () => {
  let app: INestApplication<App>;
  let db: Client;
  let factoryB: number;
  let estateA: number;
  let estateB: number;
  let routeB: number;
  let agentB: number;
  const tokens = {} as Record<Who, string>;
  const today = colomboToday();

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

  const prices = async (who: Who, estateId: number, kind = '') =>
    (
      await as(
        who,
        'get',
        `/mobile/fertilizer/prices?estateId=${estateId}${kind ? `&kind=${kind}` : ''}`,
      ).expect(200)
    ).body as Listed[];

  const order = (who: Who, estateId: number, item: string, kg: number) =>
    as(who, 'post', `/mobile/estates/${estateId}/fertilizer/requests`, {
      items: [{ item, quantityKg: kg }],
      reason: TAG,
    });

  const cleanUp = async () => {
    const reqs = (
      await db.query<{ id: number }>(
        `SELECT id FROM fertilizer_requests WHERE justification = $1`,
        [TAG],
      )
    ).rows.map((r) => r.id);
    const batches = (
      await db.query<{ id: number }>(
        `SELECT id FROM fertilizer_batches WHERE lot_number = $1`,
        [LOT],
      )
    ).rows.map((r) => r.id);
    await db.query(
      `DELETE FROM fertilizer_charges WHERE fertilizer_request_id = ANY($1)`,
      [reqs],
    );
    await db.query(
      `DELETE FROM stock_movements WHERE batch_id = ANY($1) OR linked_request_id = ANY($2)`,
      [batches, reqs],
    );
    await db.query(
      `DELETE FROM fertilizer_allocations WHERE request_id = ANY($1)`,
      [reqs],
    );
    await db.query(
      `DELETE FROM fertilizer_deliveries WHERE request_id = ANY($1)`,
      [reqs],
    );
    await db.query(
      `DELETE FROM fertilizer_request_events WHERE request_id = ANY($1)`,
      [reqs],
    );
    await db.query(
      `DELETE FROM fertilizer_notifications WHERE request_id = ANY($1)`,
      [reqs],
    );
    await db.query(`DELETE FROM fertilizer_requests WHERE id = ANY($1)`, [
      reqs,
    ]);
    await db.query(`DELETE FROM fertilizer_batches WHERE id = ANY($1)`, [
      batches,
    ]);
    await db.query(`DELETE FROM supply_items WHERE name LIKE $1`, [
      `${PREFIX}%`,
    ]);
    await db.query(`DELETE FROM route_assignments WHERE created_by = $1`, [BY]);
    await db.query(
      `DELETE FROM route_schedule_overrides WHERE created_by = $1`,
      [BY],
    );
  };

  beforeAll(async () => {
    assertLocalDatabaseUrl(process.env.DATABASE_URL);
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    await assertLocalServer(db);

    const one = async <T>(sql: string, params: unknown[]): Promise<T> => {
      const r = await db.query<T & Record<string, unknown>>(sql, params);
      if (!r.rows[0])
        throw new Error('Run `npm run seed:second-factory` first.');
      return r.rows[0];
    };
    factoryB = (
      await one<{ id: number }>(`SELECT id FROM factories WHERE name = $1`, [
        SECOND_FACTORY_NAME,
      ])
    ).id;
    const b = await one<{ id: number; route_id: number }>(
      `SELECT e.id, e.route_id FROM estates e
         JOIN tea_estate_owners o ON o.id = e.owner_id
         JOIN users u ON u.id = o.user_id
        WHERE u.phone = $1 ORDER BY e.id LIMIT 1`,
      [SECOND_FACTORY_USERS.owner.phone],
    );
    estateB = b.id;
    routeB = b.route_id;
    agentB = (
      await one<{ id: number }>(
        `SELECT id FROM collection_agents WHERE factory_id = $1 ORDER BY id LIMIT 1`,
        [factoryB],
      )
    ).id;
    estateA = (
      await one<{ id: number }>(
        `SELECT e.id FROM estates e
           JOIN tea_estate_owners o ON o.id = e.owner_id
           JOIN users u ON u.id = o.user_id
          WHERE u.phone = $1 AND e.route_id IS NOT NULL ORDER BY e.id LIMIT 1`,
        [OWNER_PHONE],
      )
    ).id;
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
    const signIn = async (phone: string, path = '/auth/login') =>
      (
        (
          await request(app.getHttpServer())
            .post(path)
            .send({ phone, password })
            .expect(201)
        ).body as { accessToken: string }
      ).accessToken;
    tokens.owner = await signIn(OWNER_PHONE);
    tokens.officer = await signIn(OFFICER_PHONE);
    tokens.ownerB = await signIn(SECOND_FACTORY_USERS.owner.phone);
    tokens.officerB = await signIn(SECOND_FACTORY_USERS.officer.phone);
    tokens.agentB = await signIn(
      SECOND_FACTORY_USERS.agent.phone,
      '/auth/agent/login',
    );

    // factory B's free Dhal (no price) with stock; factory A's Lentils, which B never has
    await as('officerB', 'post', '/fertilizer/items', {
      name: DHAL,
      kind: 'Beneficiary',
      category: 'Food',
      unit: 'kg',
    }).expect(201);
    await as('officer', 'post', '/fertilizer/items', {
      name: LENTILS,
      kind: 'Beneficiary',
      category: 'Food',
      unit: 'kg',
    }).expect(201);
    await as('officerB', 'post', '/fertilizer/batches', {
      item: DHAL,
      quantityKg: 100,
      unit: 'kg',
      receivedDate: '2026-12-01',
      expiryDate: '2028-01-01',
      lotNumber: LOT,
    }).expect(201);
  });

  afterAll(async () => {
    await cleanUp().catch(() => undefined);
    await app?.close();
    await db?.end();
  });

  it("each estate app lists its own factory's active items; a free beneficiary item is No charge", async () => {
    const b = await prices('ownerB', estateB, 'Beneficiary');
    expect(b.find((p) => p.item === DHAL)).toEqual({
      item: DHAL,
      priceSet: false,
      ratePerKg: null,
      unit: null,
      bagSizeKg: null,
      pricePerUnit: null,
      effectiveDate: null,
      kind: 'Beneficiary',
      category: 'Food',
      description: null,
      noCharge: true,
      canOrder: true,
    });
    expect(b.map((p) => p.item)).not.toContain(LENTILS);
    expect(b.every((p) => p.kind === 'Beneficiary')).toBe(true);

    const a = (await prices('owner', estateA)).map((p) => p.item);
    expect(a).toContain(LENTILS);
    expect(a).not.toContain(DHAL);
    // an unknown kind is a clear 400
    await as(
      'owner',
      'get',
      `/mobile/fertilizer/prices?estateId=${estateA}&kind=Seeds`,
    ).expect(400);
  });

  it("another factory's item can't be requested, by the officer or in the estate app", async () => {
    const before = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM fertilizer_requests`,
    );
    const logged = await as('officerB', 'post', '/fertilizer/requests', {
      estateId: String(estateB),
      items: [{ item: LENTILS, quantityKg: 5 }],
      paymentMethod: 'deduct',
      reason: TAG,
    }).expect(400);
    expect((logged.body as { message: string }).message).toBe(
      `${LENTILS} is not on this factory's item list. Add it on the Items page first (Fertilizer → Items).`,
    );
    await order('ownerB', estateB, LENTILS, 5).expect(400);
    await order('owner', estateA, DHAL, 5).expect(400);
    const after = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM fertilizer_requests`,
    );
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });

  it('the whole free story on factory B: asked → approved → delivered, nothing charged, factory A untouched', async () => {
    const chargesA = async () =>
      (
        await db.query<{ n: number; rs: string | null }>(
          `SELECT count(*)::int AS n, sum(total_charge)::text AS rs FROM fertilizer_charges c
             JOIN fertilizer_requests r ON r.id = c.fertilizer_request_id
            WHERE r.factory_id <> $1`,
          [factoryB],
        )
      ).rows[0];
    const aBefore = await chargesA();

    // the owner asks in the estate app, by any spelling: saved under the item's exact name
    const asked = (
      await order('ownerB', estateB, ` ${DHAL.toLowerCase()} `, 20).expect(201)
    ).body as { requests: OwnerView[] };
    const id = asked.requests[0].id;
    expect(asked.requests[0]).toMatchObject({
      item: DHAL,
      kind: 'Beneficiary',
      noCharge: true,
      ratePerKg: null,
      estimatedRs: 0,
    });
    // factory A never sees it
    await as('officer', 'get', `/fertilizer/requests/${id}`).expect(404);

    // factory B approves it with no price: No charge, rate 0
    const approved = await as(
      'officerB',
      'patch',
      `/fertilizer/requests/${id}/decide`,
      { decision: 'approve' },
    ).expect(200);
    expect(approved.body).toMatchObject({
      status: 'Approved',
      kind: 'Beneficiary',
      noCharge: true,
      ratePerKg: 0,
    });
    // B's route has no collection days: B's agent runs it today (both added for this test,
    // removed at the end)
    await db.query(
      `INSERT INTO route_assignments
         (route_id, agent_id, type, status, valid_from, created_by, reason, factory_id)
       VALUES ($1, $2, 'PERMANENT', 'ACTIVE', '2026-01-01', $3, $4, $5)`,
      [routeB, agentB, BY, TAG, factoryB],
    );
    // today and tomorrow (ready takes the next day after today; the date then moves to today)
    const tomorrow = new Date(`${today}T00:00:00Z`);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    for (const date of [today, tomorrow.toISOString().slice(0, 10)]) {
      await db.query(
        `INSERT INTO route_schedule_overrides (route_id, date, kind, reason, created_by)
         SELECT $1, $2, 'ADD', $3, $4
          WHERE NOT EXISTS (SELECT 1 FROM route_schedule_overrides WHERE route_id = $1 AND date = $2)`,
        [routeB, date, TAG, BY],
      );
    }
    await as('officerB', 'post', `/fertilizer/requests/${id}/ready`, {}).expect(
      201,
    );

    const view = (
      await as('ownerB', 'get', `/mobile/fertilizer/requests/${id}`).expect(200)
    ).body as OwnerView;
    if (view.deliveryDate !== today) {
      await as(
        'officerB',
        'patch',
        `/fertilizer/requests/${id}/delivery-date`,
        { date: today, reason: TAG },
      ).expect(200);
    }
    await as('officerB', 'post', `/fertilizer/requests/${id}/handover`, {
      qtyKg: 20,
    }).expect(201);
    const tasks = (
      await as('agentB', 'get', '/dispatch/me/fertilizer').expect(200)
    ).body as { deliveryId: number; requestId: string }[];
    const task = tasks.find((t) => t.requestId === id);
    expect(task).toBeDefined();
    const now = new Date().toISOString();
    await as(
      'agentB',
      'post',
      `/dispatch/me/fertilizer/${task!.deliveryId}/pickup`,
      { qtyKg: 20, recordedAt: now, syncKey: `benef-e2e-pickup-${id}` },
    ).expect(201);
    await as(
      'agentB',
      'post',
      `/dispatch/me/fertilizer/${task!.deliveryId}/delivered`,
      {
        deliveredQtyKg: 20,
        ownerName: 'Seed owner B',
        ownerConfirmed: true,
        photo: { takenAt: now },
        recordedAt: now,
        syncKey: `benef-e2e-delivered-${id}`,
      },
    ).expect(201);

    // delivered, the stock went out, and nothing is owed
    expect(
      (
        await as('ownerB', 'get', `/mobile/fertilizer/requests/${id}`).expect(
          200,
        )
      ).body,
    ).toMatchObject({
      status: 'Delivered',
      noCharge: true,
      ratePerKg: null,
      estimatedRs: 0,
    });
    const detail = (
      await as('officerB', 'get', `/fertilizer/requests/${id}`).expect(200)
    ).body as {
      noCharge: boolean;
      charges: unknown[];
      payment: { amountOwedRs: number };
    };
    expect(detail).toMatchObject({ noCharge: true, charges: [] });
    expect(detail.payment.amountOwedRs).toBe(0);
    const charges = await db.query(
      `SELECT 1 FROM fertilizer_charges c JOIN fertilizer_requests r ON r.id = c.fertilizer_request_id
        WHERE r.justification = $1`,
      [TAG],
    );
    expect(charges.rowCount).toBe(0);
    const left = await db.query<{ quantity_kg: string }>(
      `SELECT quantity_kg FROM fertilizer_batches WHERE lot_number = $1`,
      [LOT],
    );
    expect(Number(left.rows[0].quantity_kg)).toBe(80);
    // factory A's charges are exactly as before
    expect(await chargesA()).toEqual(aBefore);
  });

  it('an item deactivated after the request: the count shows first, approval is refused, reject works; another factory sees nothing', async () => {
    const dhal = (
      (await as('officerB', 'get', '/fertilizer/items').expect(200)).body as {
        id: number;
        name: string;
      }[]
    ).find((i) => i.name === DHAL)!;
    const logged = (
      await as('officerB', 'post', '/fertilizer/requests', {
        estateId: String(estateB),
        items: [{ item: DHAL, quantityKg: 5 }],
        paymentMethod: 'deduct',
        reason: TAG,
      }).expect(201)
    ).body as { requests: { id: string }[] };
    const id = logged.requests[0].id;

    // shown before confirming; factory A can't even see B's item
    expect(
      (
        await as(
          'officerB',
          'get',
          `/fertilizer/items/${dhal.id}/open-requests`,
        ).expect(200)
      ).body,
    ).toEqual({ item: DHAL, waiting: 1, inProgress: 0 });
    await as(
      'officer',
      'get',
      `/fertilizer/items/${dhal.id}/open-requests`,
    ).expect(404);

    await as('officerB', 'patch', `/fertilizer/items/${dhal.id}`, {
      active: false,
    }).expect(200);
    try {
      const refused = await as(
        'officerB',
        'patch',
        `/fertilizer/requests/${id}/decide`,
        { decision: 'approve' },
      ).expect(409);
      expect((refused.body as { message: string }).message).toBe(
        `${DHAL} was deactivated on the Items page after this request was made. Reactivate it to approve, or reject the request.`,
      );
      const detail = (
        await as('officerB', 'get', `/fertilizer/requests/${id}`).expect(200)
      ).body as { status: string; itemActive: boolean };
      expect(detail).toMatchObject({ status: 'Requested', itemActive: false });
      await as('officerB', 'patch', `/fertilizer/requests/${id}/decide`, {
        decision: 'reject',
        reason: TAG,
      }).expect(200);
    } finally {
      await as('officerB', 'patch', `/fertilizer/items/${dhal.id}`, {
        active: true,
      }).expect(200);
    }
  });
});
