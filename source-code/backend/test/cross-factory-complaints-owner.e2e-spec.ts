/**
 * #208 on a real database: complaints raised from the estate app. Who reaches which estate and
 * complaint, the two windows (the month's settlement for weight, 48 hours after the last delivered
 * part for fertilizer), two taps at the same moment, and the whole fertilizer story: the owner
 * raises → the Managers are told → the officer acknowledges → the admin resolves → the owner is told
 * each step and sees the staff as "Factory". Factory B never sees any of it.
 *
 * Runs with the cross-factory suite (same name prefix, same CI job): a LOCAL database with
 * `migration:run`, `seed` and `seed:second-factory`, and DATABASE_URL set explicitly. Every row this
 * test writes is its own (ids starting E2E-CO-, or TAG as the reason) and is removed before and after.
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

const TAG = 'complaints owner e2e (test row)';
/** Delivery ids this test writes; ≤ 20 characters. */
const OPEN_DELIVERY = 'E2E-CO-OPEN';
const SETTLED_DELIVERY = 'E2E-CO-SETTLED';
const UNGRADED_DELIVERY = 'E2E-CO-UNGRADED';
const SETTLEMENT_ID = 'E2E-CO-SET-1';
/** A month long before any seeded settlement. */
const SETTLED_DAY = '2020-03-16';
const SETTLED_PERIOD = 'March 2020';

const OWNER_PHONE = '0788157139';
const MANAGER_PHONE = '0788157140';
const ADMIN_PHONE = '0771234567';
const OFFICER_PHONE = '0771234568';
const FACTORY_MANAGER_PHONE = '0771234569';

const noLimit: ThrottlerStorage = {
  increment: () =>
    Promise.resolve({
      totalHits: 1,
      timeToExpire: 60,
      isBlocked: false,
      timeToBlockExpire: 0,
    }),
};

type Who =
  | 'owner'
  | 'manager'
  | 'ownerB'
  | 'staffB'
  | 'admin'
  | 'officer'
  | 'factoryManager';

interface OwnerComplaint {
  id: string;
  kind: 'weight' | 'fertilizer';
  status: string;
  raisedBy: string;
  description: string;
  delivery: { id: string } | null;
  fertilizer: {
    requestId: string;
    item: string;
    deliveredKg: number;
    part: { date: string; kg: number } | null;
    complaintDeadline: string | null;
  } | null;
  history: { at: string; step: string; by: string }[];
  finalNote: string | null;
  resolvedAt: string | null;
}

interface Raised {
  created: boolean;
  complaint: OwnerComplaint;
}

describe('the estate app complaints API (#208)', () => {
  let app: INestApplication<App>;
  let db: Client;
  let estateId: number;
  let ownerId: number;
  let routeId: number;
  let otherEstateId: number;
  /** Fertilizer requests this test writes: delivered 2 h ago, 49 h ago, and not delivered. */
  let freshId: number;
  let oldId: number;
  let undeliveredId: number;
  let freshRef: string;
  const tokens = {} as Record<Who, string>;
  const today = colomboToday();

  const as = (who: Who, method: 'get' | 'post', url: string, body?: object) =>
    request(app.getHttpServer())
      [method](url)
      .set('Authorization', `Bearer ${tokens[who]}`)
      .send(body);

  const myRequestIds = async () =>
    (
      await db.query<{ id: number }>(
        `SELECT id FROM fertilizer_requests WHERE justification = $1`,
        [TAG],
      )
    ).rows.map((r) => r.id);

  const cleanUp = async () => {
    const requests = await myRequestIds();
    const complaints = (
      await db.query<{ id: number }>(
        `SELECT id FROM complaints
          WHERE collection_record_id LIKE 'E2E-CO-%' OR fertilizer_request_id = ANY($1)`,
        [requests],
      )
    ).rows.map((r) => r.id);
    const codes = complaints.map((id) => `C-${id}`);
    await db.query(
      `DELETE FROM notifications
        WHERE reference_type = 'complaint'
          AND (reference_key = ANY($1) OR reference_id = ANY($2::int[]))`,
      [codes, complaints],
    );
    await db.query(`DELETE FROM complaints WHERE id = ANY($1)`, [complaints]);
    await db.query(
      `DELETE FROM delivery_grade_lines WHERE delivery_id LIKE 'E2E-CO-%'`,
    );
    await db.query(
      `DELETE FROM tea_collection_records WHERE id LIKE 'E2E-CO-%'`,
    );
    await db.query(`DELETE FROM settlements WHERE id = $1`, [SETTLEMENT_ID]);
    await db.query(
      `DELETE FROM fertilizer_deliveries WHERE request_id = ANY($1)`,
      [requests],
    );
    await db.query(`DELETE FROM fertilizer_requests WHERE id = ANY($1)`, [
      requests,
    ]);
  };

  const addDelivery = async (id: string, day: string, graded: boolean) => {
    await db.query(
      `INSERT INTO tea_collection_records
         (id, estate_id, estate_ref, estate_name, route_id, route_name, weight_kg, status,
          collection_date, factory_id, graded_at)
       SELECT $1, e.id, '', e.name, e.route_id, r.name, 120, $3, $2, 1, $4
         FROM estates e JOIN routes r ON r.id = e.route_id WHERE e.id = $5`,
      [id, day, 'collected', graded ? new Date() : null, estateId],
    );
    if (graded) {
      await db.query(
        `INSERT INTO delivery_grade_lines (delivery_id, grade, weight_kg, graded_by)
         VALUES ($1, 'super', 70, $2), ($1, 'normal', 40, $2)`,
        [id, TAG],
      );
    }
  };

  /** A delivered (or approved) request of 50 kg Urea; the part reached the server `hoursAgo` ago. */
  const addRequest = async (hoursAgo: number | null): Promise<number> => {
    const r = await db.query<{ id: number }>(
      `INSERT INTO fertilizer_requests
         (estate_id, owner_id, item, quantity_kg, justification, owner_status, factory_id,
          factory_status, origin, status, approved_qty_kg, dispatched_qty_kg, delivered_qty_kg,
          route_id, rate_per_kg, decided_by, decided_on)
       VALUES ($1, $2, 'Urea Fertilizer', 50, $3, 'approved', 1, 'approved', 'mobile', $4, 50,
               $5, $5, $6, 90, 'e2e', now())
       RETURNING id`,
      [
        estateId,
        ownerId,
        TAG,
        hoursAgo === null ? 'Approved' : 'Delivered',
        hoursAgo === null ? 0 : 50,
        routeId,
      ],
    );
    const id = r.rows[0].id;
    if (hoursAgo !== null) {
      await db.query(
        `INSERT INTO fertilizer_deliveries
           (request_id, attempt_no, estate_id, route_id, scheduled_date, outcome,
            delivered_qty_kg, recorded_at, synced_at, owner_name, owner_confirmed_at, factory_id)
         VALUES ($1, 1, $2, $3, $4, 'delivered', 50,
                 now() - make_interval(hours => $5) - interval '30 minutes',
                 now() - make_interval(hours => $5), 'Owner', now() - make_interval(hours => $5), 1)`,
        [id, estateId, routeId, today, hoursAgo],
      );
    }
    return id;
  };

  beforeAll(async () => {
    assertLocalDatabaseUrl(process.env.DATABASE_URL);
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    await assertLocalServer(db);

    const m = await db.query<{
      estate_id: number;
      owner_id: number;
      route_id: number;
    }>(
      `SELECT m.estate_id, e.owner_id, e.route_id FROM tea_estate_managers m
         JOIN estate_employees ee ON ee.id = m.employee_id
         JOIN users u ON u.id = ee.user_id
         JOIN estates e ON e.id = m.estate_id
        WHERE u.phone = $1`,
      [MANAGER_PHONE],
    );
    ({ estate_id: estateId, owner_id: ownerId, route_id: routeId } = m.rows[0]);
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
    await addDelivery(OPEN_DELIVERY, today, true);
    await addDelivery(SETTLED_DELIVERY, SETTLED_DAY, true);
    await addDelivery(UNGRADED_DELIVERY, today, false);
    await db.query(
      `INSERT INTO settlements (id, estate_id, estate_name, period, super_rate, normal_rate,
                                status, processed_by, processed_on, factory_id)
       SELECT $1, e.id, e.name, $2, 200, 150, 'processed', 'e2e', now(), 1
         FROM estates e WHERE e.id = $3`,
      [SETTLEMENT_ID, SETTLED_PERIOD, estateId],
    );
    freshId = await addRequest(2);
    oldId = await addRequest(49);
    undeliveredId = await addRequest(null);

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
    tokens.owner = await signIn(OWNER_PHONE);
    tokens.manager = await signIn(MANAGER_PHONE);
    tokens.ownerB = await signIn(SECOND_FACTORY_USERS.owner.phone);
    tokens.staffB = await signIn(SECOND_FACTORY_USERS.admin.phone);
    tokens.admin = await signIn(ADMIN_PHONE);
    tokens.officer = await signIn(OFFICER_PHONE);
    tokens.factoryManager = await signIn(FACTORY_MANAGER_PHONE);

    const detail = (
      await as('owner', 'get', `/mobile/fertilizer/requests/${freshId}`).expect(
        200,
      )
    ).body as { id: string };
    freshRef = detail.id;
  });

  afterAll(async () => {
    await cleanUp().catch(() => undefined);
    await app?.close();
    await db?.end();
  });

  it('lists the graded deliveries to the owner only: kg and grades, no prices or names', async () => {
    const page = (
      await as('owner', 'get', `/mobile/estates/${estateId}/deliveries`).expect(
        200,
      )
    ).body as {
      items: {
        id: string;
        canComplain: boolean;
        closedReason: string | null;
        grades: { grade: string; kg: number }[];
      }[];
      total: number;
      pageSize: number;
    };
    const ids = page.items.map((i) => i.id);
    expect(ids).toContain(OPEN_DELIVERY);
    expect(ids).not.toContain(UNGRADED_DELIVERY);
    expect(page.items.find((i) => i.id === OPEN_DELIVERY)).toMatchObject({
      canComplain: true,
      closedReason: null,
    });
    const text = JSON.stringify(page);
    expect(text).not.toMatch(/rate|price|amount|Rs|graded_?by|agentName/i);
    // the settled month is on a later page or this one, closed either way
    const all = (
      await as(
        'owner',
        'get',
        `/mobile/estates/${estateId}/deliveries?page=${Math.ceil(page.total / page.pageSize)}`,
      ).expect(200)
    ).body as typeof page;
    expect(all.items.find((i) => i.id === SETTLED_DELIVERY)).toMatchObject({
      canComplain: false,
      closedReason: 'SETTLED',
    });

    await as('manager', 'get', `/mobile/estates/${estateId}/deliveries`)
      .expect(403)
      .expect((r) => expect(r.body).toMatchObject({ code: 'OWNER_ONLY' }));
    await as('ownerB', 'get', `/mobile/estates/${estateId}/deliveries`).expect(
      404,
    );
    await as(
      'owner',
      'get',
      `/mobile/estates/${otherEstateId}/deliveries`,
    ).expect(404);
    await as('staffB', 'get', `/mobile/estates/${estateId}/deliveries`).expect(
      403,
    );
  });

  it('refuses a weight complaint without a reason, on an ungraded delivery, a settled month, or not your own', async () => {
    const raise = (who: Who, id: string, description?: string) =>
      as(who, 'post', `/mobile/collections/${id}/complaints`, { description });
    await raise('owner', OPEN_DELIVERY, '  ')
      .expect(400)
      .expect((r) =>
        expect(r.body).toMatchObject({ code: 'DESCRIPTION_REQUIRED' }),
      );
    await raise('owner', UNGRADED_DELIVERY, 'Too low')
      .expect(400)
      .expect((r) => expect(r.body).toMatchObject({ code: 'NOT_GRADED' }));
    await raise('owner', SETTLED_DELIVERY, 'Too low')
      .expect(400)
      .expect((r) => expect(r.body).toMatchObject({ code: 'SETTLED' }));
    await raise('manager', OPEN_DELIVERY, 'Too low')
      .expect(403)
      .expect((r) => expect(r.body).toMatchObject({ code: 'OWNER_ONLY' }));
    await raise('ownerB', OPEN_DELIVERY, 'Too low').expect(404);
    await raise('owner', 'E2E-CO-NOPE', 'Too low').expect(404);
  });

  let weightCode: string;

  it('two taps at the same moment make one weight complaint, and the Managers are told once', async () => {
    const body = { description: 'The factory weight looks 10 kg low.' };
    const [a, b] = await Promise.all([
      as(
        'owner',
        'post',
        `/mobile/collections/${OPEN_DELIVERY}/complaints`,
        body,
      ),
      as(
        'owner',
        'post',
        `/mobile/collections/${OPEN_DELIVERY}/complaints`,
        body,
      ),
    ]);
    expect([a.status, b.status]).toEqual([201, 201]);
    const raised = [a.body as Raised, b.body as Raised];
    expect(raised.map((r) => r.created).sort()).toEqual([false, true]);
    expect(raised[0].complaint.id).toBe(raised[1].complaint.id);
    weightCode = raised[0].complaint.id;
    expect(raised[0].complaint).toMatchObject({
      kind: 'weight',
      status: 'open',
      raisedBy: 'You',
    });
    expect(raised[0].complaint.delivery?.id).toBe(OPEN_DELIVERY);
    const count = await db.query<{ n: string }>(
      `SELECT count(*) AS n FROM complaints WHERE collection_record_id = $1`,
      [OPEN_DELIVERY],
    );
    expect(Number(count.rows[0].n)).toBe(1);
    const notices = await db.query<{ role: string }>(
      `SELECT u.role FROM notifications n JOIN users u ON u.id = n.user_id
        WHERE n.reference_type = 'complaint' AND n.reference_key = $1`,
      [weightCode],
    );
    expect(notices.rows.length).toBeGreaterThan(0);
    expect(notices.rows.every((r) => r.role === 'factory_manager')).toBe(true);

    // the factory sees it; factory B does not
    await as('officer', 'get', `/collections/complaints/${weightCode}`).expect(
      200,
    );
    await as('staffB', 'get', `/collections/complaints/${weightCode}`).expect(
      404,
    );
  });

  let fertCode: string;

  it('a fertilizer complaint: inside 48 hours, once, with the deadline from the server', async () => {
    const before = (
      await as('owner', 'get', `/mobile/fertilizer/requests/${freshId}`).expect(
        200,
      )
    ).body as {
      complaint: unknown;
      complaintDeadline: string | null;
      canComplain: boolean;
    };
    expect(before.complaint).toBeNull();
    expect(before.canComplain).toBe(true);
    const deadline = new Date(before.complaintDeadline!).getTime();
    // 48 hours after the part reached the server, which was 2 hours ago
    expect(Math.abs(deadline - (Date.now() + 46 * 3600_000))).toBeLessThan(
      120_000,
    );

    const body = { description: 'Two bags were wet and caked.' };
    const url = `/mobile/fertilizer/requests/${freshRef}/complaints`;
    const [a, b] = await Promise.all([
      as('owner', 'post', url, body),
      as('owner', 'post', url, body),
    ]);
    expect([a.status, b.status]).toEqual([201, 201]);
    const raised = [a.body as Raised, b.body as Raised];
    expect(raised.map((r) => r.created).sort()).toEqual([false, true]);
    fertCode = raised[0].complaint.id;
    expect(raised[1].complaint.id).toBe(fertCode);
    expect(raised[0].complaint).toMatchObject({
      kind: 'fertilizer',
      raisedBy: 'You',
    });
    expect(raised[0].complaint.fertilizer).toMatchObject({
      requestId: freshRef,
      item: 'Urea Fertilizer',
      deliveredKg: 50,
      part: { kg: 50 },
    });
    expect(raised[0].complaint.fertilizer!.complaintDeadline).toBe(
      before.complaintDeadline,
    );

    const after = (
      await as('owner', 'get', `/mobile/fertilizer/requests/${freshId}`).expect(
        200,
      )
    ).body as { complaint: { id: string } | null; canComplain: boolean };
    expect(after.complaint?.id).toBe(fertCode);
    expect(after.canComplain).toBe(false);

    const managers = await db.query<{ n: string }>(
      `SELECT count(*) AS n FROM notifications n JOIN users u ON u.id = n.user_id
        WHERE n.reference_key = $1 AND u.role = 'factory_manager'`,
      [fertCode],
    );
    expect(Number(managers.rows[0].n)).toBeGreaterThan(0);
  });

  it('refuses after 48 hours, before delivery, for the manager and for anyone else', async () => {
    const raise = (who: Who, id: number) =>
      as(who, 'post', `/mobile/fertilizer/requests/${id}/complaints`, {
        description: 'Wet bags',
      });
    await raise('owner', oldId)
      .expect(400)
      .expect((r) => expect(r.body).toMatchObject({ code: 'WINDOW_CLOSED' }));
    await raise('owner', undeliveredId)
      .expect(400)
      .expect((r) => expect(r.body).toMatchObject({ code: 'NOT_DELIVERED' }));
    await raise('manager', freshId)
      .expect(403)
      .expect((r) => expect(r.body).toMatchObject({ code: 'OWNER_ONLY' }));
    await raise('ownerB', freshId).expect(404);
    await raise('staffB', freshId).expect(403);
    const old = (
      await as('owner', 'get', `/mobile/fertilizer/requests/${oldId}`).expect(
        200,
      )
    ).body as { canComplain: boolean };
    expect(old.canComplain).toBe(false);
  });

  it("the owner and the manager read their estate's complaints; nobody else does", async () => {
    const mine = (await as('owner', 'get', '/mobile/complaints').expect(200))
      .body as OwnerComplaint[];
    expect(mine.map((c) => c.id)).toEqual(
      expect.arrayContaining([weightCode, fertCode]),
    );
    const managerView = (
      await as('manager', 'get', `/mobile/complaints/${fertCode}`).expect(200)
    ).body as OwnerComplaint;
    expect(managerView.raisedBy).toBe('Estate owner');

    const b = (await as('ownerB', 'get', '/mobile/complaints').expect(200))
      .body as OwnerComplaint[];
    expect(b.map((c) => c.id)).not.toContain(fertCode);
    await as('ownerB', 'get', `/mobile/complaints/${fertCode}`).expect(404);
    await as('ownerB', 'get', `/mobile/complaints/${weightCode}`).expect(404);
    await as('owner', 'get', '/mobile/complaints/C-999999999').expect(404);
    await as('staffB', 'get', '/mobile/complaints').expect(403);
    await as(
      'owner',
      'get',
      `/mobile/complaints?estateId=EST-${String(otherEstateId).padStart(4, '0')}`,
    ).expect(404);
  });

  it('factory B never reaches the fertilizer complaint; factory A acknowledges and resolves it', async () => {
    await as('staffB', 'get', `/collections/complaints/${fertCode}`).expect(
      404,
    );
    await as(
      'staffB',
      'post',
      `/collections/complaints/${fertCode}/acknowledge`,
    ).expect(404);
    await as('staffB', 'post', `/collections/complaints/${fertCode}/resolve`, {
      note: 'Not ours',
    }).expect(404);
    const listB = (
      await as('staffB', 'get', '/collections/complaints').expect(200)
    ).body as { id: string }[];
    expect(listB.map((c) => c.id)).not.toContain(fertCode);

    const list = (
      await as(
        'officer',
        'get',
        '/collections/complaints?type=fertilizer',
      ).expect(200)
    ).body as { id: string; kind: string }[];
    expect(list.map((c) => c.id)).toContain(fertCode);
    expect(list.every((c) => c.kind === 'fertilizer')).toBe(true);

    const money = async () =>
      (
        await db.query<Record<string, unknown>>(
          `SELECT r.status, r.delivered_qty_kg, r.rate_per_kg, r.payment_method,
                  (SELECT count(*) FROM fertilizer_payments p WHERE p.request_id = r.id) AS payments,
                  (SELECT count(*) FROM fertilizer_allocations a WHERE a.request_id = r.id) AS allocations
             FROM fertilizer_requests r WHERE r.id = $1`,
          [freshId],
        )
      ).rows;
    const beforeMoney = await money();

    // a Manager only views
    await as(
      'factoryManager',
      'post',
      `/collections/complaints/${fertCode}/acknowledge`,
    ).expect(403);
    await as(
      'officer',
      'post',
      `/collections/complaints/${fertCode}/acknowledge`,
    ).expect(201);
    await as('officer', 'post', `/collections/complaints/${fertCode}/resolve`, {
      note: 'Replaced',
    }).expect(403);
    await as('admin', 'post', `/collections/complaints/${fertCode}/resolve`, {
      note: 'Two bags replaced on the next run.',
    }).expect(201);
    expect(await money()).toEqual(beforeMoney);

    const seen = (
      await as('owner', 'get', `/mobile/complaints/${fertCode}`).expect(200)
    ).body as OwnerComplaint;
    expect(seen).toMatchObject({
      status: 'resolved',
      finalNote: 'Two bags replaced on the next run.',
    });
    expect(seen.history.map((h) => [h.step, h.by])).toEqual([
      ['raised', 'You'],
      ['acknowledged', 'Factory'],
      ['resolved', 'Factory'],
    ]);
    expect(JSON.stringify(seen)).not.toMatch(/Officer|Admin|Silva|Perera/);

    // different people, so the owner keeps both notices
    const owner = await db.query<{ title: string }>(
      `SELECT n.title FROM notifications n JOIN users u ON u.id = n.user_id
        WHERE u.phone = $1 AND n.reference_type = 'complaint' AND n.reference_key = $2
        ORDER BY n.id`,
      [OWNER_PHONE, fertCode],
    );
    expect(owner.rows.map((r) => r.title)).toEqual([
      'Fertilizer complaint acknowledged',
      'Fertilizer complaint resolved',
    ]);

    // resolved, so the owner may raise again inside the window
    const again = (
      await as('owner', 'get', `/mobile/fertilizer/requests/${freshId}`).expect(
        200,
      )
    ).body as { canComplain: boolean };
    expect(again.canComplain).toBe(true);
  });
});
