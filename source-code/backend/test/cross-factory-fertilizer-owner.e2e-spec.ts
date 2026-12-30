/**
 * #222 on a real database: the estate app's fertilizer API. Who reaches which estate, a repeated
 * tap, a manager's request hidden from the factory until the owner approves it, and the whole
 * story: the manager asks → the owner approves → the factory approves → the agent delivers → the
 * charge the owner sees. Decision 4: the owner chooses the payment method, the factory may change it
 * until pickup (the owner is told, it is audited), and a change and a pickup at the same moment.
 *
 * Runs with the cross-factory suite (same name prefix, same CI job): a LOCAL database with
 * `migration:run`, `seed` and `seed:second-factory`, Redis, and DATABASE_URL set explicitly.
 * The seeded estate manager manages the seeded owner's estate; factory B's owner owns another.
 * Requests this test writes carry TAG as their reason; undecided ones are removed at the start,
 * so a rerun starts the same. Money is checked as before → after.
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
import { colomboToday } from '../src/plucking/plucking-dates';

jest.setTimeout(120_000);

const TAG = 'fertilizer owner e2e (test row)';
const OVERRIDE_BY = 'fertilizer owner e2e';
/** The seed's estate owner, the manager of that owner's first estate, and factory A's officer. */
const OWNER_PHONE = '0788157139';
const MANAGER_PHONE = '0788157140';
const OFFICER_PHONE = '0771234568';
const UREA = 'Urea Fertilizer';

const noLimit: ThrottlerStorage = {
  increment: () =>
    Promise.resolve({
      totalHits: 1,
      timeToExpire: 60,
      isBlocked: false,
      timeToBlockExpire: 0,
    }),
};

type Who = 'owner' | 'manager' | 'ownerB' | 'staffB' | 'officer' | 'agent';

interface OwnerView {
  id: string;
  orderRef: string;
  status: string;
  stage: string;
  ownerApproval: string | null;
  canDecide: boolean;
  ratePerKg: number | null;
  priceNowPerKg: number | null;
  deliveryDate: string | null;
  paymentMethodCode: string;
  paymentMethodLock: string | null;
  timeline: { action: string; by: string }[];
}

const LOCKED = "The payment method can't be changed after pickup.";

interface Order {
  orderRef: string;
  repeated: boolean;
  waitingForOwner: boolean;
  requests: OwnerView[];
}

interface Charges {
  outstandingRs: number;
  estates: {
    estateId: string;
    outstandingRs: number;
    charges: { requestId: string; totalRs: number; status: string }[];
  }[];
}

/** The first value under `key` anywhere in a JSON tree (the dashboard nests its queues). */
function findKeyed(tree: unknown, key: string): { count: number } | undefined {
  if (Array.isArray(tree)) {
    for (const x of tree) {
      const hit = findKeyed(x, key);
      if (hit) return hit;
    }
  } else if (tree && typeof tree === 'object') {
    const o = tree as Record<string, unknown>;
    if (o.key === key && typeof o.count === 'number') {
      return o as { count: number };
    }
    for (const v of Object.values(o)) {
      const hit = findKeyed(v, key);
      if (hit) return hit;
    }
  }
  return undefined;
}

describe('the estate app fertilizer API (#222)', () => {
  let app: INestApplication<App>;
  let db: Client;
  let estateId: number;
  let routeId: number;
  let otherEstateId: number;
  let agentPhone: string;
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

  const ask = (who: Who, kg: number, estate = estateId) =>
    as(who, 'post', `/mobile/estates/${estate}/fertilizer/requests`, {
      items: [{ item: UREA, quantityKg: kg }],
      reason: TAG,
    });

  /** What the factory sees: its request list, one request, stock, dashboard and search. */
  const factoryView = async (id: string) => {
    const list = (
      await as('officer', 'get', '/fertilizer/requests').expect(200)
    ).body as { id: string }[];
    const one = await as('officer', 'get', `/fertilizer/requests/${id}`);
    const positions = (
      await as('officer', 'get', '/fertilizer/positions').expect(200)
    ).body as { item: string; pendingCount: number }[];
    const dashboard = (
      await as('officer', 'get', '/dashboard/summary').expect(200)
    ).body as unknown;
    const search = await as(
      'officer',
      'get',
      `/search?q=${encodeURIComponent(id)}`,
    ).expect(200);
    return {
      listed: list.some((r) => r.id === id),
      detail: one.status,
      pending: positions.find((p) => p.item === UREA)?.pendingCount ?? 0,
      toDecide: findKeyed(dashboard, 'fertilizerToDecide')?.count ?? 0,
      // the result items only: the response also repeats the term (query, view-all links)
      searched: (
        search.body as { groups: { items: { id: string }[] }[] }
      ).groups.some((g) => g.items.some((x) => x.id === id)),
    };
  };

  /** The estate's route runs today: a one-day override, removed again at the end. */
  const routeRunsToday = async () => {
    const runs = await db.query(
      `SELECT 1 FROM route_schedule_overrides WHERE route_id = $1 AND date = $2`,
      [routeId, today],
    );
    if (runs.rowCount === 0) {
      await db.query(
        `INSERT INTO route_schedule_overrides (route_id, date, kind, reason, created_by)
         VALUES ($1, $2, 'ADD', $3, $4)`,
        [routeId, today, TAG, OVERRIDE_BY],
      );
    }
  };

  const cleanUp = async () => {
    // only undecided rows: what the factory approved and delivered stays, as real history
    const ids = (
      await db.query<{ id: number }>(
        `SELECT r.id FROM fertilizer_requests r
          WHERE r.justification = $1 AND r.status IN ('Requested', 'Rejected')
            AND NOT EXISTS (SELECT 1 FROM fertilizer_deliveries d WHERE d.request_id = r.id)
            AND NOT EXISTS (SELECT 1 FROM fertilizer_allocations a WHERE a.request_id = r.id)`,
        [TAG],
      )
    ).rows.map((r) => r.id);
    await db.query(
      `DELETE FROM notifications WHERE dedupe_key LIKE 'fert-owner-%'`,
    );
    await db.query(
      `DELETE FROM notifications n USING fertilizer_requests r
        WHERE r.justification = $1 AND n.dedupe_key LIKE 'fert-paymethod:' || r.id || ':%'`,
      [TAG],
    );
    await db.query(
      `DELETE FROM fertilizer_request_events WHERE request_id = ANY($1)`,
      [ids],
    );
    await db.query(
      `DELETE FROM fertilizer_notifications WHERE request_id = ANY($1)`,
      [ids],
    );
    await db.query(`DELETE FROM fertilizer_requests WHERE id = ANY($1)`, [ids]);
    await db.query(
      `DELETE FROM route_schedule_overrides WHERE created_by = $1`,
      [OVERRIDE_BY],
    );
  };

  beforeAll(async () => {
    assertLocalDatabaseUrl(process.env.DATABASE_URL);
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    await assertLocalServer(db);

    const m = await db.query<{ estate_id: number; route_id: number }>(
      `SELECT m.estate_id, e.route_id FROM tea_estate_managers m
         JOIN estate_employees ee ON ee.id = m.employee_id
         JOIN users u ON u.id = ee.user_id
         JOIN estates e ON e.id = m.estate_id
        WHERE u.phone = $1`,
      [MANAGER_PHONE],
    );
    estateId = m.rows[0].estate_id;
    routeId = m.rows[0].route_id;
    const b = await db.query<{ id: number }>(
      `SELECT e.id FROM estates e
         JOIN tea_estate_owners o ON o.id = e.owner_id
         JOIN users u ON u.id = o.user_id
        WHERE u.phone = $1 ORDER BY e.id LIMIT 1`,
      [SECOND_FACTORY_USERS.owner.phone],
    );
    if (!b.rows[0]) throw new Error('Run `npm run seed:second-factory` first.');
    otherEstateId = b.rows[0].id;
    // the agent who runs the estate's route (route → agent → HR employee → login)
    const a = await db.query<{ phone: string }>(
      `SELECT u.phone FROM route_assignments ra
         JOIN collection_agents ca ON ca.id = ra.agent_id
         JOIN employees em ON em.id = ca.hr_employee_id
         JOIN users u ON u.id = em.user_id
        WHERE ra.route_id = $1 AND ra.type = 'PERMANENT' AND ra.status = 'ACTIVE'
        ORDER BY ra.id LIMIT 1`,
      [routeId],
    );
    agentPhone = a.rows[0].phone;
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
    tokens.manager = await signIn(MANAGER_PHONE);
    tokens.ownerB = await signIn(SECOND_FACTORY_USERS.owner.phone);
    tokens.staffB = await signIn(SECOND_FACTORY_USERS.admin.phone);
    tokens.officer = await signIn(OFFICER_PHONE);
    tokens.agent = await signIn(agentPhone, '/auth/agent/login');
  });

  afterAll(async () => {
    await db
      ?.query(`DELETE FROM route_schedule_overrides WHERE created_by = $1`, [
        OVERRIDE_BY,
      ])
      .catch(() => undefined);
    await app?.close();
    await db?.end();
  });

  it("shows today's prices to the owner and the manager, and to nobody else", async () => {
    for (const who of ['owner', 'manager'] as const) {
      const r = await as(
        who,
        'get',
        `/mobile/fertilizer/prices?estateId=${estateId}`,
      ).expect(200);
      expect(r.body).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ item: UREA, ratePerKg: 90 }),
        ]),
      );
    }
    await as(
      'ownerB',
      'get',
      `/mobile/fertilizer/prices?estateId=${estateId}`,
    ).expect(404);
    await as(
      'staffB',
      'get',
      `/mobile/fertilizer/prices?estateId=${estateId}`,
    ).expect(403);
  });

  let waitingId: string;

  it("a manager's request waits for the owner, hidden from every factory view", async () => {
    const before = await factoryView('FR-0000-0000');
    const res = await ask('manager', 30).expect(201);
    const order = res.body as Order;
    expect(order).toMatchObject({ repeated: false, waitingForOwner: true });
    waitingId = order.requests[0].id;
    expect(order.requests[0]).toMatchObject({
      stage: 'Waiting for the owner',
      ownerApproval: 'pending',
      priceNowPerKg: 90,
    });

    const seen = await factoryView(waitingId);
    expect(seen).toEqual({
      listed: false,
      detail: 404,
      pending: before.pending,
      toDecide: before.toDecide,
      searched: false,
    });
    // the officer can't act on it either
    await as('officer', 'patch', `/fertilizer/requests/${waitingId}/decide`, {
      decision: 'approve',
    }).expect(404);

    // the owner is told and sees it as theirs to decide
    const inbox = await db.query<{ type: string }>(
      `SELECT n.type FROM notifications n JOIN users u ON u.id = n.user_id
        WHERE u.phone = $1 AND n.dedupe_key = $2`,
      [OWNER_PHONE, `fert-owner-ask:${order.orderRef}`],
    );
    expect(inbox.rows).toEqual([{ type: 'fertilizer_approval' }]);
    const waiting = (
      await as(
        'owner',
        'get',
        '/mobile/fertilizer/requests?waiting=true',
      ).expect(200)
    ).body as OwnerView[];
    expect(waiting.find((r) => r.id === waitingId)).toMatchObject({
      canDecide: true,
    });
  });

  it("only the owner decides; other people's estates are 404", async () => {
    await as(
      'manager',
      'post',
      `/mobile/fertilizer/requests/${waitingId}/owner-approve`,
    ).expect(403);
    await as(
      'ownerB',
      'post',
      `/mobile/fertilizer/requests/${waitingId}/owner-approve`,
    ).expect(404);
    await as(
      'ownerB',
      'post',
      `/mobile/fertilizer/requests/${waitingId}/owner-reject`,
      { reason: 'x' },
    ).expect(404);
    // no body: a reason is required (400, never a crash)
    await as(
      'owner',
      'post',
      `/mobile/fertilizer/requests/${waitingId}/owner-reject`,
    ).expect(400);
    await as(
      'ownerB',
      'get',
      `/mobile/fertilizer/requests/${waitingId}`,
    ).expect(404);
    await as(
      'ownerB',
      'get',
      `/mobile/fertilizer/requests?estateId=${estateId}`,
    ).expect(404);
    await ask('ownerB', 10).expect(404);
    await as(
      'manager',
      'get',
      `/mobile/fertilizer/requests?estateId=${otherEstateId}`,
    ).expect(404);
    await ask('manager', 10, otherEstateId).expect(404);
    // only the owner chooses the payment method
    const chose = await as(
      'manager',
      'post',
      `/mobile/estates/${estateId}/fertilizer/requests`,
      {
        items: [{ item: UREA, quantityKg: 10 }],
        reason: TAG,
        paymentMethod: 'cash',
      },
    ).expect(403);
    expect((chose.body as { message: string }).message).toBe(
      'Only the estate owner chooses the payment method.',
    );
    await as('manager', 'get', '/mobile/fertilizer/charges').expect(403);
    await as('staffB', 'get', '/mobile/fertilizer/requests').expect(403);
    const mine = (
      await as('ownerB', 'get', '/mobile/fertilizer/requests').expect(200)
    ).body as OwnerView[];
    expect(mine.some((r) => r.id === waitingId)).toBe(false);
  });

  it('the owner rejects with a reason; the manager is told and the factory never sees it', async () => {
    const r = await as(
      'owner',
      'post',
      `/mobile/fertilizer/requests/${waitingId}/owner-reject`,
      {
        reason: 'We still have bags in the store',
      },
    ).expect(201);
    expect(r.body).toMatchObject({
      status: 'Rejected',
      stage: 'Rejected by the owner',
      ownerApproval: 'rejected',
    });
    expect((await factoryView(waitingId)).listed).toBe(false);
    const told = await db.query<{ body: string }>(
      `SELECT n.body FROM notifications n JOIN users u ON u.id = n.user_id
        WHERE u.phone = $1 AND n.type = 'fertilizer_update'
          AND n.dedupe_key LIKE 'fert-owner-rejected:%'`,
      [MANAGER_PHONE],
    );
    expect(told.rows[0].body).toContain('We still have bags in the store');
    const audit = await db.query<{
      role: string;
      factory_id: number | null;
      reason: string;
    }>(
      `SELECT role, factory_id, reason FROM audit_logs
        WHERE action = 'Rejected the estate manager''s fertilizer request' AND record = $1`,
      [waitingId],
    );
    expect(audit.rows).toEqual([
      {
        role: 'Estate Owner',
        factory_id: null,
        reason: 'We still have bags in the store',
      },
    ]);
  });

  it('two taps at the same moment make one order', async () => {
    const [a, b] = await Promise.all([ask('manager', 35), ask('manager', 35)]);
    const orders = [a.body as Order, b.body as Order];
    expect(orders[0].orderRef).toBe(orders[1].orderRef);
    expect(orders.map((o) => o.repeated).sort()).toEqual([false, true]);
    const n = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM fertilizer_requests WHERE order_ref = $1`,
      [orders[0].orderRef],
    );
    expect(n.rows[0].n).toBe(1);
  });

  it('the whole story: manager asks → owner approves → factory approves → delivered → the owner owes it', async () => {
    const owedBefore = (
      (
        await as(
          'owner',
          'get',
          `/mobile/fertilizer/charges?estateId=${estateId}`,
        ).expect(200)
      ).body as Charges
    ).outstandingRs;
    const before = await factoryView('FR-0000-0000');
    const id = ((await ask('manager', 25).expect(201)).body as Order)
      .requests[0].id;

    // the owner approves and chooses cash: now the factory sees it everywhere
    const ok = await as(
      'owner',
      'post',
      `/mobile/fertilizer/requests/${id}/owner-approve`,
      { paymentMethod: 'cash' },
    ).expect(201);
    expect(ok.body).toMatchObject({
      ownerApproval: 'approved',
      stage: 'Requested',
      paymentMethodCode: 'cash',
      paymentMethodLock: null,
    });
    // a second tap changes nothing
    await as(
      'owner',
      'post',
      `/mobile/fertilizer/requests/${id}/owner-approve`,
    ).expect(201);
    expect(await factoryView(id)).toEqual({
      listed: true,
      detail: 200,
      pending: before.pending + 1,
      toDecide: before.toDecide + 1,
      searched: true,
    });
    const audit = await db.query<{
      role: string;
      factory_id: number | null;
      before: unknown;
      after: unknown;
    }>(
      `SELECT role, factory_id, before, after FROM audit_logs
        WHERE action = 'Approved the estate manager''s fertilizer request' AND record = $1`,
      [id],
    );
    expect(audit.rows).toEqual([
      {
        role: 'Estate Owner',
        factory_id: 1,
        before: { paymentMethod: 'deduct' },
        after: { paymentMethod: 'cash' },
      },
    ]);

    // the factory approves (the price is fixed) and gets it ready
    await as('officer', 'patch', `/fertilizer/requests/${id}/decide`, {
      decision: 'approve',
    }).expect(200);
    await as('officer', 'post', `/fertilizer/requests/${id}/ready`, {}).expect(
      201,
    );
    // the route runs today for this test (removed again at the end), and the delivery moves to today
    await routeRunsToday();
    let view = (
      await as('owner', 'get', `/mobile/fertilizer/requests/${id}`).expect(200)
    ).body as OwnerView;
    expect(view).toMatchObject({ status: 'Ready for dispatch', ratePerKg: 90 });
    if (view.deliveryDate !== today) {
      await as('officer', 'patch', `/fertilizer/requests/${id}/delivery-date`, {
        date: today,
        reason: TAG,
      }).expect(200);
    }
    view = (
      await as('owner', 'get', `/mobile/fertilizer/requests/${id}`).expect(200)
    ).body as OwnerView;
    expect(view.deliveryDate).toBe(today);

    // before pickup the factory may change the owner's choice: the owner is told, it is audited
    const changed = await as(
      'officer',
      'patch',
      `/fertilizer/requests/${id}/payment-method`,
      { method: 'deduct' },
    ).expect(200);
    expect(changed.body).toMatchObject({
      payment: { method: 'deduct' },
      paymentMethodLock: null,
    });
    const notice = await db.query<{
      type: string;
      title: string;
      body: string;
    }>(
      `SELECT n.type, n.title, n.body FROM notifications n JOIN users u ON u.id = n.user_id
        WHERE u.phone = $1 AND n.dedupe_key LIKE 'fert-paymethod:%' AND n.body LIKE $2`,
      [OWNER_PHONE, `%${id}%`],
    );
    expect(notice.rows).toEqual([
      {
        type: 'fertilizer_update',
        title: 'Fertilizer payment method changed',
        body: expect.stringContaining(
          'Cash → Deduct from tea payment',
        ) as unknown,
      },
    ]);
    const changeAudit = await db.query<{
      factory_id: number | null;
      before: unknown;
      after: unknown;
    }>(
      `SELECT factory_id, before, after FROM audit_logs
        WHERE action = 'Changed fertilizer payment method' AND record = $1`,
      [id],
    );
    expect(changeAudit.rows).toEqual([
      {
        factory_id: 1,
        before: { paymentMethod: 'cash' },
        after: { paymentMethod: 'deduct' },
      },
    ]);

    await as('officer', 'post', `/fertilizer/requests/${id}/handover`, {
      qtyKg: 25,
    }).expect(201);
    // after pickup: refused with the reason, and both apps show it as locked
    const late = await as(
      'officer',
      'patch',
      `/fertilizer/requests/${id}/payment-method`,
      { method: 'cash' },
    ).expect(409);
    expect((late.body as { message: string }).message).toBe(LOCKED);
    expect(
      (
        (await as('officer', 'get', `/fertilizer/requests/${id}`).expect(200))
          .body as { paymentMethodLock: string | null }
      ).paymentMethodLock,
    ).toBe(LOCKED);
    expect(
      (
        (
          await as('owner', 'get', `/mobile/fertilizer/requests/${id}`).expect(
            200,
          )
        ).body as OwnerView
      ).paymentMethodLock,
    ).toBe(LOCKED);

    // the agent picks it up and delivers it, with the owner's confirmation
    const tasks = (
      await as('agent', 'get', '/dispatch/me/fertilizer').expect(200)
    ).body as {
      deliveryId: number;
      requestId: string;
    }[];
    const task = tasks.find((t) => t.requestId === id);
    expect(task).toBeDefined();
    const now = new Date().toISOString();
    await as(
      'agent',
      'post',
      `/dispatch/me/fertilizer/${task!.deliveryId}/pickup`,
      {
        qtyKg: 25,
        recordedAt: now,
        syncKey: `owner-e2e-pickup-${id}`,
      },
    ).expect(201);
    await as(
      'agent',
      'post',
      `/dispatch/me/fertilizer/${task!.deliveryId}/delivered`,
      {
        deliveredQtyKg: 25,
        ownerName: 'Seed owner',
        ownerConfirmed: true,
        photo: { takenAt: now },
        recordedAt: now,
        syncKey: `owner-e2e-delivered-${id}`,
      },
    ).expect(201);

    // what the owner sees: delivered, and Rs 2,250 more to pay, pending deduction
    view = (
      await as('owner', 'get', `/mobile/fertilizer/requests/${id}`).expect(200)
    ).body as OwnerView;
    expect(view).toMatchObject({ status: 'Delivered', ratePerKg: 90 });
    expect(view.timeline.map((e) => e.by)).toEqual(
      expect.arrayContaining(['Factory', 'Collection agent']),
    );
    const owed = (
      await as(
        'owner',
        'get',
        `/mobile/fertilizer/charges?estateId=${estateId}`,
      ).expect(200)
    ).body as Charges;
    expect(owed.outstandingRs).toBe(owedBefore + 2250);
    expect(
      owed.estates[0].charges.find((c) => c.requestId === id),
    ).toMatchObject({
      totalRs: 2250,
      status: 'Pending deduction',
    });
    // the charge took the method the request had at pickup
    const charge = await db.query<{ payment_method: string }>(
      `SELECT c.payment_method FROM fertilizer_charges c
         JOIN fertilizer_requests r ON r.id = c.fertilizer_request_id
        WHERE r.justification = $1 AND c.payment_method IS NOT NULL
        ORDER BY c.id DESC LIMIT 1`,
      [TAG],
    );
    expect(charge.rows).toEqual([{ payment_method: 'deduct' }]);
    // the manager was told at each owner step, never shown the money
    const told = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM notifications n JOIN users u ON u.id = n.user_id
        WHERE u.phone = $1 AND n.dedupe_key LIKE 'fert-owner-approved:%'`,
      [MANAGER_PHONE],
    );
    expect(told.rows[0].n).toBeGreaterThanOrEqual(1);
  });

  it('a change and a pickup at the same moment: one runs after the other, never a change after pickup', async () => {
    // the owner's own request goes straight to the factory
    const id = ((await ask('owner', 20).expect(201)).body as Order).requests[0]
      .id;
    await as('officer', 'patch', `/fertilizer/requests/${id}/decide`, {
      decision: 'approve',
    }).expect(200);
    await as('officer', 'post', `/fertilizer/requests/${id}/ready`, {}).expect(
      201,
    );
    await routeRunsToday();
    const view = (
      await as('owner', 'get', `/mobile/fertilizer/requests/${id}`).expect(200)
    ).body as OwnerView;
    if (view.deliveryDate !== today) {
      await as('officer', 'patch', `/fertilizer/requests/${id}/delivery-date`, {
        date: today,
        reason: TAG,
      }).expect(200);
    }

    const [pickup, change] = await Promise.all([
      as('officer', 'post', `/fertilizer/requests/${id}/handover`, {
        qtyKg: 20,
      }),
      as('officer', 'patch', `/fertilizer/requests/${id}/payment-method`, {
        method: 'cash',
      }),
    ]);
    expect(pickup.status).toBe(201);
    expect([200, 409]).toContain(change.status);

    const row = await db.query<{
      id: number;
      status: string;
      payment_method: string;
    }>(
      `SELECT r.id, r.status, r.payment_method FROM fertilizer_requests r
        WHERE r.justification = $1 ORDER BY r.id DESC LIMIT 1`,
      [TAG],
    );
    expect(row.rows[0].status).toBe('Picked up');
    const events = (
      await db.query<{ action: string; to_status: string | null }>(
        `SELECT action, to_status FROM fertilizer_request_events
          WHERE request_id = $1 ORDER BY id`,
        [row.rows[0].id],
      )
    ).rows;
    const changedAt = events.findIndex(
      (e) => e.action === 'Payment method changed',
    );
    const pickedAt = events.findIndex((e) => e.to_status === 'Picked up');
    if (change.status === 200) {
      // the change ran first and the pickup carried it
      expect(row.rows[0].payment_method).toBe('cash');
      expect(changedAt).toBeGreaterThanOrEqual(0);
      expect(changedAt).toBeLessThan(pickedAt);
    } else {
      expect((change.body as { message: string }).message).toBe(LOCKED);
      expect(row.rows[0].payment_method).toBe('deduct');
      expect(changedAt).toBe(-1);
    }
  });
});
