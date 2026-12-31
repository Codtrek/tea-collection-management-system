/**
 * Saved twice (bug hunt 31 Dec, PR A) on a real database: the same request sent twice at the
 * same moment, as two real HTTP requests. Exactly one wins; the other gets a clear 409 (or the
 * "already cancelled" 400), never a 500, and the rows show the action happened once.
 *
 * Runs with the cross-factory suite: a LOCAL database with `migration:run`, `seed` and
 * `seed:second-factory`, and DATABASE_URL set explicitly. Everything it creates carries MARK (or
 * is found by id) and is removed afterwards; the two deliveries it corrects are put back as they
 * were, so a rerun starts the same.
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
import { formatEmployeeId } from '../src/employees/employee-map';
import { formatEstateId } from '../src/estates/estate-map';
import {
  assertLocalDatabaseUrl,
  assertLocalServer,
} from '../src/local-db-guard';
import { colomboToday } from '../src/plucking/plucking-dates';

jest.setTimeout(180_000);

const MARK = 'E2E double submit';
const LOT = 'E2E-DOUBLE-SUBMIT';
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
type Res = { status: number; body: { message?: string | string[] } };

const plusDays = (date: string, n: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const plusMonths = (date: string, n: number) => {
  const d = new Date(`${date.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
};
const text = (r: Res) =>
  Array.isArray(r.body.message) ? r.body.message.join(' ') : r.body.message;

/** One of the two won (2xx) and the other was refused with `status` and `message`. */
function oneWins(results: Res[], status: number, message: string): Res {
  const ok = results.filter((r) => r.status >= 200 && r.status < 300);
  const refused = results.filter((r) => r.status === status);
  console.log(
    'DBG',
    expect.getState().currentTestName,
    JSON.stringify(results.map((r) => [r.status, text(r)])),
  );
  // the statuses and messages are part of what is compared, so a failure shows them
  expect({
    ok: ok.length,
    refused: refused.length,
    got: results.map((r) => `${r.status} ${text(r) ?? ''}`),
  }).toEqual({ ok: 1, refused: 1, got: expect.any(Array) as unknown });
  expect(text(refused[0])).toContain(message);
  return ok[0];
}

describe('the same request twice at the same moment (bug hunt PR A)', () => {
  let app: INestApplication<App>;
  let db: Client;
  const tokens = {} as Record<Who, string>;
  const today = colomboToday();
  const created = {
    deliveries: new Map<
      string,
      { record: Record<string, unknown>; lines: unknown[] }
    >(),
  };

  const as = (who: Who, method: 'post' | 'patch', url: string, body?: object) =>
    request(app.getHttpServer())
      [method](url)
      .set('Authorization', `Bearer ${tokens[who]}`)
      .send(body)
      .then((r) => ({ status: r.status, body: r.body as Res['body'] }));
  /** The same request twice, sent together. */
  const twice = (
    who: Who,
    method: 'post' | 'patch',
    url: string,
    body?: object,
  ) => Promise.all([as(who, method, url, body), as(who, method, url, body)]);
  const one = async <T>(sql: string, params: unknown[] = []) =>
    (await db.query(sql, params)).rows[0] as T;
  const count = async (sql: string, params: unknown[] = []) =>
    Number((await one<{ n: string }>(sql, params)).n);

  const cleanUp = async () => {
    // corrections: requests, their revisions, adjustments, outbox and inbox rows
    const reqIds = (
      await db.query<{ id: number }>(
        `SELECT id FROM grade_correction_requests WHERE reason = $1`,
        [MARK],
      )
    ).rows.map((r) => r.id);
    await db.query(
      `DELETE FROM settlement_adjustments WHERE request_id = ANY($1)`,
      [reqIds],
    );
    await db.query(
      `DELETE FROM delivery_grade_revisions WHERE request_id = ANY($1)`,
      [reqIds],
    );
    await db.query(
      `DELETE FROM grading_notifications WHERE dedupe_key LIKE ANY($1)`,
      [reqIds.map((id) => `%:${id}%`)],
    );
    await db.query(`DELETE FROM grade_correction_requests WHERE id = ANY($1)`, [
      reqIds,
    ]);
    // the corrected deliveries, back as they were
    for (const [id, snap] of created.deliveries) {
      await db.query(
        `DELETE FROM delivery_grade_lines WHERE delivery_id = $1`,
        [id],
      );
      await db.query(
        `INSERT INTO delivery_grade_lines
         SELECT * FROM json_populate_recordset(NULL::delivery_grade_lines, $1::json)`,
        [JSON.stringify(snap.lines)],
      );
      const cols = Object.keys(snap.record).filter((c) => c !== 'id');
      await db.query(
        `UPDATE tea_collection_records SET (${cols.map((c) => `"${c}"`).join(', ')}) =
           (SELECT ${cols.map((c) => `"${c}"`).join(', ')}
              FROM json_populate_record(NULL::tea_collection_records, $1::json))
         WHERE id = $2`,
        [JSON.stringify(snap.record), id],
      );
      await db.query(
        `DELETE FROM notifications WHERE reference_key = $1 AND type = 'grade_correction_decided'`,
        [id],
      );
    }
    created.deliveries.clear();
    // advances and their reschedules
    await db.query(
      `DELETE FROM advance_reschedules WHERE note = $1 OR advance_id IN (SELECT id FROM salary_advances WHERE reason = $1)`,
      [MARK],
    );
    await db.query(
      `DELETE FROM notifications WHERE reference_key IN (SELECT id FROM salary_advances WHERE reason = $1)
          OR reference_key IN (SELECT id FROM estate_advances WHERE reason = $1)`,
      [MARK],
    );
    await db.query(`DELETE FROM salary_advances WHERE reason = $1`, [MARK]);
    await db.query(
      `DELETE FROM estate_advance_reschedules WHERE note = $1 OR advance_id IN (SELECT id FROM estate_advances WHERE reason = $1)`,
      [MARK],
    );
    await db.query(`DELETE FROM estate_advances WHERE reason = $1`, [MARK]);
    await db.query(`DELETE FROM notifications WHERE body LIKE $1`, [
      `%${MARK}%`,
    ]);
    // stock
    const batchIds = (
      await db.query<{ id: number }>(
        `SELECT id FROM fertilizer_batches WHERE lot_number = $1`,
        [LOT],
      )
    ).rows.map((r) => r.id);
    await db.query(`DELETE FROM stock_movements WHERE batch_id = ANY($1)`, [
      batchIds,
    ]);
    await db.query(`DELETE FROM fertilizer_batches WHERE id = ANY($1)`, [
      batchIds,
    ]);
    // versions
    await db.query(`DELETE FROM grade_rates WHERE reason = $1`, [MARK]);
    await db.query(`DELETE FROM transport_rates WHERE reason = $1`, [MARK]);
    await db.query(`DELETE FROM fertilizer_item_prices WHERE reason = $1`, [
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

  describe('salary advances', () => {
    /** An Active employee of factory 1 with no advances at all. */
    const freeEmployee = async () =>
      (
        await one<{ id: number }>(
          `SELECT e.id FROM employees e
            WHERE e.factory_id = 1 AND e.status = 'Active'
              AND NOT EXISTS (SELECT 1 FROM salary_advances a WHERE a.employee_id = e.id)
            ORDER BY e.id LIMIT 1`,
        )
      ).id;

    it('#1 two requests for one employee: one Pending advance, the other 409', async () => {
      const id = await freeEmployee();
      const res = await twice('officer', 'post', '/employees/advances', {
        employeeId: formatEmployeeId(id),
        amount: 1000,
        reason: MARK,
        repayment: 'single',
      });
      oneWins(res, 409, 'already has an open advance');
      expect(
        await count(
          `SELECT count(*) AS n FROM salary_advances WHERE employee_id = $1 AND reason = $2`,
          [id, MARK],
        ),
      ).toBe(1);
    });

    it('A4 two reschedule requests for one advance: one waiting, the other 409', async () => {
      // its own Approved advance (one request, then the Administrator approves it)
      const asked = await as('officer', 'post', '/employees/advances', {
        employeeId: formatEmployeeId(await freeEmployee()),
        amount: 1000,
        reason: MARK,
        repayment: 'single',
      });
      expect(asked.status).toBe(201);
      const id = (asked.body as unknown as { id: string }).id;
      const decided = await as(
        'admin',
        'patch',
        `/employees/advances/${id}/decide`,
        {
          decision: 'approve',
        },
      );
      expect(decided.status).toBe(200);
      const res = await twice(
        'officer',
        'post',
        `/employees/advances/${id}/reschedules`,
        {
          installmentAmount: 500,
          startMonth: plusMonths(today, 2),
          note: MARK,
        },
      );
      oneWins(res, 409, 'already waiting for approval');
      expect(
        await count(
          `SELECT count(*) AS n FROM advance_reschedules WHERE advance_id = $1 AND status = 'Pending'`,
          [id],
        ),
      ).toBe(1);
    });
  });

  describe('estate advances', () => {
    it('A4 two reschedule requests for one estate advance: one waiting, the other 409', async () => {
      const { id: estateId } = await one<{ id: number }>(
        `SELECT e.id FROM estates e
           JOIN estate_factory_memberships m ON m.estate_id = e.id
          WHERE m.factory_id = 1 AND m.status = 'approved' AND e.status = 'active'
            AND NOT EXISTS (SELECT 1 FROM estate_advances a WHERE a.estate_id = e.id)
          ORDER BY e.id LIMIT 1`,
      );
      const issued = await as('officer', 'post', '/estates/advances', {
        estateId: formatEstateId(estateId),
        amount: 1000,
        reason: MARK,
      });
      expect(issued.status).toBe(201);
      const aid = (issued.body as unknown as { id: string }).id;
      const res = await twice(
        'officer',
        'post',
        `/estates/advances/${aid}/reschedules`,
        {
          installmentAmount: 500,
          startMonth: plusMonths(today, 2),
          note: MARK,
        },
      );
      oneWins(res, 409, 'already waiting for approval');
      expect(
        await count(
          `SELECT count(*) AS n FROM estate_advance_reschedules WHERE advance_id = $1 AND status = 'Pending'`,
          [aid],
        ),
      ).toBe(1);
    });
  });

  describe('fertilizer stock', () => {
    /** A new 400 kg batch of factory 1 (lot LOT, removed by cleanUp). */
    const newBatch = async () => {
      const reg = await as('officer', 'post', '/fertilizer/batches', {
        item: 'Urea Fertilizer',
        category: 'Fertilizer',
        quantityKg: 400,
        unit: 'kg',
        receivedDate: today,
        expiryDate: plusDays(today, 365),
        lotNumber: LOT,
      });
      expect(reg.status).toBe(201);
      const batchId = (reg.body as unknown as { id: string }).id;
      return { batchId, dbId: Number(batchId.replace('FB-', '')) };
    };

    it('#2 two stock-outs of the whole batch: one goes out, the other 409; the ledger matches the batch', async () => {
      const { batchId, dbId } = await newBatch();
      const res = await twice('officer', 'post', '/fertilizer/movements', {
        type: 'Outgoing',
        batchId,
        quantityKg: 400,
        date: today,
        destination: MARK,
      });
      oneWins(res, 409, 'Cannot exceed available stock');
      const b = await one<{ q: string; out: string }>(
        `SELECT b.quantity_kg AS q,
                (SELECT coalesce(sum(quantity_kg), 0) FROM stock_movements
                  WHERE batch_id = b.id AND type = 'Outgoing') AS out
           FROM fertilizer_batches b WHERE b.id = $1`,
        [dbId],
      );
      expect({ batch: Number(b.q), out: Number(b.out) }).toEqual({
        batch: 0,
        out: 400,
      });
    });

    it('A3 two stock-ins to one batch: both count', async () => {
      const { batchId, dbId } = await newBatch();
      const res = await twice('officer', 'post', '/fertilizer/movements', {
        type: 'Incoming',
        batchId,
        quantityKg: 100,
        unitCost: 10,
        date: today,
      });
      expect(res.map((r) => r.status)).toEqual([201, 201]);
      const b = await one<{ q: string }>(
        `SELECT quantity_kg AS q FROM fertilizer_batches WHERE id = $1`,
        [dbId],
      );
      expect(Number(b.q)).toBe(600);
    });
  });

  describe('grading corrections', () => {
    /** A graded delivery of factory 1, past its window, with ≥ 2 kg Super, kept to put back. */
    const pick = async (settled: boolean) => {
      // `settled`: one whose estate has a processed settlement in this factory, to link it to
      const { id, settlement } = await one<{
        id: string;
        settlement: string | null;
      }>(
        `SELECT r.id,
                (SELECT s.id FROM settlements s
                  WHERE s.estate_id = r.estate_id AND s.factory_id = 1 AND s.status = 'processed'
                  ORDER BY s.id LIMIT 1) AS settlement
           FROM tea_collection_records r
          WHERE r.factory_id = 1 AND r.status = 'confirmed' AND r.settlement_id IS NULL
            AND (r.locked_at IS NULL OR r.locked_at < now())
            AND EXISTS (SELECT 1 FROM delivery_grade_lines l
                         WHERE l.delivery_id = r.id AND l.grade = 'super' AND l.weight_kg >= 2)
            AND NOT EXISTS (SELECT 1 FROM grade_correction_requests q
                             WHERE q.delivery_id = r.id AND q.status = 'pending')
            AND ($1 = false OR EXISTS (SELECT 1 FROM settlements s
                  WHERE s.estate_id = r.estate_id AND s.factory_id = 1 AND s.status = 'processed'))
            AND NOT (r.id = ANY($2))
          ORDER BY r.collection_date DESC, r.id LIMIT 1`,
        [settled, [...created.deliveries.keys()]],
      );
      const record = (
        await one<{ j: Record<string, unknown> }>(
          `SELECT row_to_json(t) AS j FROM tea_collection_records t WHERE id = $1`,
          [id],
        )
      ).j;
      // as JSON from the database: `graded_at` has no time zone, and a JS Date would shift it
      const lines = (
        await one<{ j: { grade: string; weight_kg: number }[] }>(
          `SELECT json_agg(t ORDER BY t.id) AS j FROM delivery_grade_lines t WHERE delivery_id = $1`,
          [id],
        )
      ).j;
      created.deliveries.set(id, { record, lines });
      // settled: paid in that settlement (put back by cleanUp from the snapshot above), so an
      // approved correction carries a money adjustment to the next settlement
      if (settled) {
        await db.query(
          `UPDATE tea_collection_records SET settlement_id = $1 WHERE id = $2`,
          [settlement, id],
        );
      }
      // the same total, 1 kg moved from Super to Normal: no weight mismatch is touched
      const kg = (g: string) =>
        lines
          .filter((l) => l.grade === g)
          .reduce((s, l) => s + Number(l.weight_kg), 0);
      const next = [
        { grade: 'Super', weightKg: Math.round((kg('super') - 1) * 100) / 100 },
        {
          grade: 'Normal',
          weightKg: Math.round((kg('normal') + 1) * 100) / 100,
        },
      ];
      return { id, lines: next };
    };
    const requestFor = async (deliveryId: string) =>
      (
        await one<{ id: number }>(
          `SELECT id FROM grade_correction_requests WHERE delivery_id = $1 AND reason = $2 AND status = 'pending'`,
          [deliveryId, MARK],
        )
      ).id;

    it('A5 two correction requests for one delivery: one waiting, the other 409', async () => {
      const d = await pick(false);
      const res = await twice(
        'officer',
        'post',
        `/collections/${d.id}/corrections`,
        {
          lines: d.lines,
          reason: MARK,
        },
      );
      oneWins(res, 409, 'already waiting for a Manager');
      expect(
        await count(
          `SELECT count(*) AS n FROM grade_correction_requests WHERE delivery_id = $1 AND status = 'pending'`,
          [d.id],
        ),
      ).toBe(1);
    });

    it('A5 two approvals of one request on a settled delivery: one revision and ONE adjustment, the other 409', async () => {
      const d = await pick(true);
      const asked = await as(
        'officer',
        'post',
        `/collections/${d.id}/corrections`,
        {
          lines: d.lines,
          reason: MARK,
        },
      );
      expect(asked.status).toBe(201);
      const rid = await requestFor(d.id);
      const res = await twice(
        'manager',
        'post',
        `/collections/corrections/${rid}/approve`,
        {
          note: MARK,
        },
      );
      oneWins(res, 409, 'This request was already approved');
      expect(
        await count(
          `SELECT count(*) AS n FROM delivery_grade_revisions WHERE request_id = $1`,
          [rid],
        ),
      ).toBe(1);
      expect(
        await count(
          `SELECT count(*) AS n FROM settlement_adjustments WHERE request_id = $1`,
          [rid],
        ),
      ).toBe(1);
    });

    it('A5 two rejections of one request: one decision, the other 409', async () => {
      const d = await pick(false);
      const asked = await as(
        'officer',
        'post',
        `/collections/${d.id}/corrections`,
        {
          lines: d.lines,
          reason: MARK,
        },
      );
      expect(asked.status).toBe(201);
      const rid = await requestFor(d.id);
      const res = await twice(
        'manager',
        'post',
        `/collections/corrections/${rid}/reject`,
        {
          note: MARK,
        },
      );
      oneWins(res, 409, 'This request was already rejected');
    });
  });

  describe('rate and price versions', () => {
    const auditCount = (action: string, record: string) =>
      count(
        `SELECT count(*) AS n FROM audit_logs WHERE action = $1 AND record = $2 AND factory_id = 1`,
        [action, record],
      );
    // each test its own far-future date and figure, so none depends on another (a version equal
    // to the one before it would be refused as "nothing would change")
    const gradeBody = (days: number, rate = 123.45) => ({
      superRate: rate,
      normalRate: 67.89,
      effectiveDate: plusDays(today, days),
      reason: MARK,
    });
    const priceBody = (days: number, price = 123.45) => ({
      item: 'Urea Fertilizer',
      unit: 'kg',
      pricePerUnit: price,
      effectiveDate: plusDays(today, days),
      reason: MARK,
    });
    const transportBody = (months: number, amount = 1234) => ({
      amount,
      effectiveMonth: plusMonths(today, months),
      reason: MARK,
    });

    it('A6 grade rates: two versions for one date at once → one, the other 409 (not 500)', async () => {
      oneWins(
        await twice('admin', 'post', '/admin/grade-rates', gradeBody(400)),
        409,
        'already starts on',
      );
      expect(
        await count(
          `SELECT count(*) AS n FROM grade_rates WHERE reason = $1 AND effective_date = $2`,
          [MARK, plusDays(today, 400)],
        ),
      ).toBe(1);
    });

    it('A7 grade rates: one cancelled twice at once → cancelled once, the other "already cancelled"', async () => {
      const body = gradeBody(401, 124.45);
      expect(
        (await as('admin', 'post', '/admin/grade-rates', body)).status,
      ).toBe(201);
      const { id } = await one<{ id: string }>(
        `SELECT id FROM grade_rates WHERE reason = $1 AND effective_date = $2`,
        [MARK, body.effectiveDate],
      );
      const record = `Rates effective ${body.effectiveDate}`;
      const before = await auditCount(
        'Cancelled scheduled grade rates',
        record,
      );
      oneWins(
        await twice('admin', 'post', `/admin/grade-rates/${id}/cancel`, {
          reason: MARK,
        }),
        400,
        'already cancelled',
      );
      expect(await auditCount('Cancelled scheduled grade rates', record)).toBe(
        before + 1,
      );
    });

    it('A6 transport charge: two versions for one month at once → one, the other 409 (not 500)', async () => {
      oneWins(
        await twice(
          'admin',
          'post',
          '/admin/transport-rates',
          transportBody(14),
        ),
        409,
        'already starts on',
      );
      expect(
        await count(
          `SELECT count(*) AS n FROM transport_rates WHERE reason = $1 AND effective_date = $2`,
          [MARK, `${plusMonths(today, 14)}-01`],
        ),
      ).toBe(1);
    });

    it('A7 transport charge: one cancelled twice at once → cancelled once, the other "already cancelled"', async () => {
      const body = transportBody(15, 1235);
      expect(
        (await as('admin', 'post', '/admin/transport-rates', body)).status,
      ).toBe(201);
      const { id } = await one<{ id: number }>(
        `SELECT id FROM transport_rates WHERE reason = $1 AND effective_date = $2`,
        [MARK, `${body.effectiveMonth}-01`],
      );
      const before = await count(
        `SELECT count(*) AS n FROM audit_logs WHERE action = 'Cancelled scheduled transport charge' AND factory_id = 1`,
      );
      oneWins(
        await twice('admin', 'post', `/admin/transport-rates/${id}/cancel`, {
          reason: MARK,
        }),
        400,
        'already cancelled',
      );
      expect(
        await count(
          `SELECT count(*) AS n FROM audit_logs WHERE action = 'Cancelled scheduled transport charge' AND factory_id = 1`,
        ),
      ).toBe(before + 1);
    });

    it('A6 item price: two prices for one item and date at once → one, the other 409 (not 500)', async () => {
      oneWins(
        await twice('admin', 'post', '/fertilizer/prices', priceBody(400)),
        409,
        'already starts on',
      );
      expect(
        await count(
          `SELECT count(*) AS n FROM fertilizer_item_prices WHERE reason = $1 AND effective_date = $2`,
          [MARK, plusDays(today, 400)],
        ),
      ).toBe(1);
    });

    it('A7 item price: one cancelled twice at once → cancelled once, the other "already cancelled"', async () => {
      const body = priceBody(401, 124.45);
      expect(
        (await as('admin', 'post', '/fertilizer/prices', body)).status,
      ).toBe(201);
      const { id } = await one<{ id: number }>(
        `SELECT id FROM fertilizer_item_prices WHERE reason = $1 AND effective_date = $2`,
        [MARK, body.effectiveDate],
      );
      const before = await auditCount(
        'Cancelled scheduled item price',
        'Urea Fertilizer',
      );
      oneWins(
        await twice('admin', 'post', `/fertilizer/prices/${id}/cancel`, {
          reason: MARK,
        }),
        400,
        'already cancelled',
      );
      expect(
        await auditCount('Cancelled scheduled item price', 'Urea Fertilizer'),
      ).toBe(before + 1);
    });
  });
});
