/**
 * Bank payment files against a real database (Bank-File-Addendum): nobody is paid twice, two
 * people at the same moment, two people to cancel, and no account number where it doesn't belong.
 *
 * It WRITES rows (settlements, payroll, bank details), so it needs a LOCAL THROWAWAY database with
 * `migration:run`, `seed` and `seed:second-factory`, Redis, and DATABASE_URL set explicitly.
 * Run: `npm run test:e2e -- bank-files`. All names and account numbers are made up.
 */
import { Logger, ValidationPipe, type INestApplication } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { Client } from 'pg';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { BankPaymentsReader } from '../src/bank-files/bank-payments.reader';
import type {
  PublicBankFile,
  PublicBankFileDetail,
  PublicBankFilePreview,
} from '../src/bank-files/bank-file-map';
import { keyToLabel } from '../src/reports/reports-map';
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

const noLimit: ThrottlerStorage = {
  increment: () =>
    Promise.resolve({
      totalHits: 1,
      timeToExpire: 60,
      isBlocked: false,
      timeToBlockExpire: 0,
    }),
};

type Method = 'get' | 'post' | 'put' | 'patch';

/** Made-up accounts, with leading zeros; none may appear in an answer, the audit log or a log. */
const ACCOUNTS = ['0011223344', '0022334455', '0033445566', '0044556677'];

describe('bank payment files (real database)', () => {
  let app: INestApplication<App>;
  let db: Client;
  const token: Record<string, string> = {};
  /** Four of factory A's estates, with bank details; and its employees. */
  let estates: number[];
  let employees: number[];
  const logged: string[] = [];
  let seq = 0;

  const call = (as: string, method: Method, url: string, body?: object) =>
    request(app.getHttpServer())
      [method](url)
      .set('Authorization', `Bearer ${token[as]}`)
      .send(body);

  /** Months nobody else uses, one per test. */
  let monthNo = 0;
  const newMonth = () => {
    monthNo += 1;
    return `${2030 + Math.floor((monthNo - 1) / 12)}-${String(((monthNo - 1) % 12) + 1).padStart(2, '0')}`;
  };

  const settlement = async (
    estateId: number,
    month: string,
    net: string,
    over: { status?: string; method?: string | null } = {},
  ): Promise<string> => {
    const id = `BFT-${++seq}`;
    await db.query(
      `INSERT INTO settlements (id, estate_id, estate_name, period, super_rate, normal_rate,
                                gross_amount, transport_cost, status, payout_method, factory_id)
       SELECT $1, e.id, e.name, $3, 0, 0, $4::numeric + 100, 100, $5, $6, 1
         FROM estates e WHERE e.id = $2`,
      [
        id,
        estateId,
        keyToLabel(month),
        net,
        over.status ?? 'processed',
        over.method === undefined ? 'bank' : over.method,
      ],
    );
    return id;
  };

  const payroll = async (
    employeeId: number,
    month: string,
    status = 'Processed',
    /** how it was going to be paid; null = an old row, processed before that was recorded */
    method: 'bank' | 'cash' | null = status === 'Processed' ? 'bank' : null,
  ): Promise<string> => {
    const id = `BFP-${++seq}`;
    await db.query(
      `INSERT INTO payroll_runs (id, employee_id, employee_name, period, gross,
                                 deductions_advances, status, payout_method, factory_id)
       SELECT $1, e.id, e.name, $3, 50000.10, 1000.05, $4, $5, 1 FROM employees e WHERE e.id = $2`,
      [id, employeeId, keyToLabel(month), status, method],
    );
    return id;
  };

  const preview = async (month: string, type = 'owners') =>
    (
      await call(
        'admin',
        'get',
        `/bank-files/preview?type=${type}&month=${month}`,
      ).expect(200)
    ).body as PublicBankFilePreview;

  const create = async (month: string, type = 'owners', as = 'admin') => {
    const p = await preview(month, type);
    return call(as, 'post', '/bank-files', {
      type,
      month,
      expectedCount: p.count,
      expectedTotal: p.total,
    });
  };

  const created = async (month: string, type = 'owners') => {
    const res = await create(month, type);
    expect(res.status).toBe(201);
    return res.body as PublicBankFile;
  };

  const cancel = async (id: number) => {
    await call('admin', 'post', `/bank-files/${id}/cancel-request`, {
      reason: 'Wrong month',
    }).expect(200);
    await call('manager', 'post', `/bank-files/${id}/cancel-confirm`).expect(
      200,
    );
  };

  const csvOf = async (id: number): Promise<string> =>
    (
      await call('admin', 'post', `/bank-files/${id}/download`, {
        format: 'csv',
      }).expect(200)
    ).text;

  /** How many live lines each payment has: never more than one. */
  const doublePaid = async () =>
    (
      await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM (
           SELECT 1 FROM bank_payment_file_lines l JOIN bank_payment_files f ON f.id = l.file_id
            WHERE f.status <> 'cancelled'
            GROUP BY coalesce(l.settlement_id, l.payroll_run_id) HAVING count(*) > 1) x`,
      )
    ).rows[0].n;

  beforeAll(async () => {
    assertLocalDatabaseUrl(process.env.DATABASE_URL);
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    await assertLocalServer(db);

    // everything the app logs, to prove no account number is in it
    for (const level of ['log', 'warn', 'error', 'debug'] as const) {
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((...args: unknown[]) => {
          logged.push(args.map((a) => JSON.stringify(a) ?? '').join(' '));
        });
    }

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

    const staff = await db.query<{ role: string; phone: string }>(
      `SELECT u.role, u.phone FROM users u JOIN factory_employees fe ON fe.user_id = u.id
        WHERE fe.factory_id = 1 AND u.role IN ('factory_admin', 'factory_manager', 'factory_officer')`,
    );
    const phone = (role: string) =>
      staff.rows.find((r) => r.role === role)!.phone;
    const password = readDevPassword();
    for (const [name, p] of [
      ['admin', phone('factory_admin')],
      ['manager', phone('factory_manager')],
      ['officer', phone('factory_officer')],
      ['adminB', SECOND_FACTORY_USERS.admin.phone],
    ]) {
      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ phone: p, password })
        .expect(201);
      token[name] = (res.body as { accessToken: string }).accessToken;
    }

    estates = [2, 3, 4, 6];
    for (const [i, id] of estates.entries()) {
      await db.query(
        `UPDATE estates SET payment_method = 'bank', bank_name = 'Example Bank',
                bank_branch = 'Example Branch', bank_account = $2 WHERE id = $1`,
        [id, ACCOUNTS[i]],
      );
    }
    employees = [1, 2, 3, 5];
    for (const [i, id] of employees.entries()) {
      await db.query(
        `UPDATE employees SET payment_method = 'bank', bank_name = 'Example Bank',
                bank_branch = 'Example Branch', bank_account = $2 WHERE id = $1`,
        [id, ACCOUNTS[i]],
      );
    }
    // the first test needs a factory that never set a start month
    await db.query('DELETE FROM bank_payment_file_lines');
    await db.query('DELETE FROM bank_payment_files');
    await db.query('DELETE FROM bank_payment_choices');
    await db.query('DELETE FROM bank_file_settings');
  });

  afterAll(async () => {
    await app?.close();
    await db?.end();
    jest.restoreAllMocks();
  });

  describe('start month', () => {
    const put = (body: object, as = 'admin') =>
      call(as, 'put', '/bank-files/settings', body);

    it('no file can be made until the Administrator sets it', async () => {
      const month = newMonth();
      await settlement(estates[0], month, '100.00');
      expect(await preview(month)).toMatchObject({
        startMonth: null,
        blocked: expect.stringMatching(/set the start month first/) as string,
        payments: [],
      });
      const res = await call('admin', 'post', '/bank-files', {
        type: 'owners',
        month,
        expectedCount: 1,
        expectedTotal: 100,
      });
      expect(res.status).toBe(409);
      expect(res.text).toMatch(/set the start month first/);
    });

    it('only the Administrator sets it; an earlier month needs a reason; all is audited', async () => {
      await put({ startMonth: '2030-02' }, 'manager').expect(403);
      await put({ startMonth: '2030-02' }, 'officer').expect(403);
      await put({ startMonth: '2030-13' }).expect(400);
      await put({ startMonth: '2030-02' }).expect(200);
      const early = await call('admin', 'post', '/bank-files', {
        type: 'owners',
        month: '2030-01',
        expectedCount: 1,
        expectedTotal: 100,
      });
      expect(early.status).toBe(409);
      expect(early.text).toMatch(/start from February 2030/);
      await put({ startMonth: '2030-01' }).expect(400);
      await put({ startMonth: '2030-01', reason: '  ' }).expect(400);
      await put({
        startMonth: '2030-01',
        reason: 'January was not paid yet',
      }).expect(200);
      const audit = await db.query(
        `SELECT action, "before", "after", reason, factory_id FROM audit_logs
          WHERE action ILIKE '%start month%' ORDER BY id`,
      );
      expect(audit.rows).toEqual([
        {
          action: 'Set the bank file start month',
          before: { startMonth: null },
          after: { startMonth: '2030-02' },
          reason: null,
          factory_id: 1,
        },
        {
          action: 'Changed the bank file start month',
          before: { startMonth: '2030-02' },
          after: { startMonth: '2030-01' },
          reason: 'January was not paid yet',
          factory_id: 1,
        },
      ]);
    });

    it('is kept per factory', async () => {
      const res = await call('adminB', 'get', '/bank-files/settings');
      expect(res.body).toMatchObject({ startMonth: null });
    });
  });

  it('lists the payments, leaves out the rest with reasons, and pays nobody', async () => {
    const month = newMonth();
    const paid = await settlement(estates[0], month, '12345.67');
    await settlement(estates[1], month, '0.00');
    await settlement(estates[2], month, '500.00', { method: 'cash' });
    await settlement(estates[3], month, '10.00', { status: 'pending' });
    await settlement(5, month, '700.00'); // no bank details

    const p = await preview(month);
    expect(p).toMatchObject({ count: 1, total: 12345.67, blocked: null });
    expect(p.payments[0]).toMatchObject({
      id: paid,
      accountMasked: '••••3344',
    });
    expect(p.leftOut.map((x) => x.code).sort()).toEqual([
      'method_changed',
      'missing_details',
      'not_positive',
      'not_processed',
    ]);

    const before = await db.query('SELECT * FROM settlements ORDER BY id');
    const file = await created(month);
    expect(file).toMatchObject({ count: 1, total: 12345.67, status: 'active' });
    const after = await db.query('SELECT * FROM settlements ORDER BY id');
    expect(after.rows).toEqual(before.rows);

    // the file's total is the screen's total, to the cent
    const csv = await csvOf(file.id);
    expect(csv).toContain(',0011223344,12345.67,');
    expect(csv.trim().split('\r\n')).toHaveLength(2);
  });

  it('adds up staff payments to the cent', async () => {
    const month = newMonth();
    for (const e of employees) await payroll(e, month);
    const file = await created(month, 'staff');
    expect(file).toMatchObject({ count: 4, total: 196000.2 });
    const amounts = (await csvOf(file.id))
      .trim()
      .split('\r\n')
      .slice(1)
      .map((r) => Math.round(Number(r.split(',')[4]) * 100));
    expect(amounts.reduce((a, b) => a + b, 0)).toBe(19600020);
  });

  it("a file holds only its own factory's payments, even in the same month", async () => {
    const month = newMonth();
    const b = (
      await db.query<{ factory: number; estate: number; employee: number }>(
        `SELECT f.id AS factory,
                (SELECT m.estate_id FROM estate_factory_memberships m
                  WHERE m.factory_id = f.id AND m.status = 'approved'
                  ORDER BY m.estate_id LIMIT 1) AS estate,
                (SELECT e.id FROM employees e WHERE e.factory_id = f.id
                  ORDER BY e.id LIMIT 1) AS employee
           FROM factories f WHERE f.name = $1`,
        [SECOND_FACTORY_NAME],
      )
    ).rows[0];
    expect(b).toMatchObject({
      estate: expect.any(Number) as number,
      employee: expect.any(Number) as number,
    });
    for (const [table, id] of [
      ['estates', b.estate],
      ['employees', b.employee],
    ] as const) {
      await db.query(
        `UPDATE ${table} SET payment_method = 'bank', bank_name = 'Example Bank',
                bank_branch = 'Example Branch', bank_account = $2 WHERE id = $1`,
        [id, ACCOUNTS[0]],
      );
    }
    // the same month in both factories: A's rows, then B's
    const mine = {
      owners: await settlement(estates[0], month, '1000.00'),
      staff: await payroll(employees[0], month),
    };
    const theirs = {
      owners: `BFT-${++seq}`,
      staff: `BFP-${++seq}`,
    };
    await db.query(
      `INSERT INTO settlements (id, estate_id, estate_name, period, super_rate, normal_rate,
                                gross_amount, transport_cost, status, payout_method, factory_id)
       SELECT $1, e.id, e.name, $3, 0, 0, 900, 100, 'processed', 'bank', $4
         FROM estates e WHERE e.id = $2`,
      [theirs.owners, b.estate, keyToLabel(month), b.factory],
    );
    await db.query(
      `INSERT INTO payroll_runs (id, employee_id, employee_name, period, gross,
                                 deductions_advances, status, payout_method, factory_id)
       SELECT $1, e.id, e.name, $3, 40000, 0, 'Processed', 'bank', $4
         FROM employees e WHERE e.id = $2`,
      [theirs.staff, b.employee, keyToLabel(month), b.factory],
    );
    await call('adminB', 'put', '/bank-files/settings', {
      startMonth: '2030-01',
    }).expect(200);

    try {
      for (const type of ['owners', 'staff'] as const) {
        const ids = async (as: string) =>
          (
            (
              await call(
                as,
                'get',
                `/bank-files/preview?type=${type}&month=${month}`,
              ).expect(200)
            ).body as PublicBankFilePreview
          ).payments.map((p) => p.id);
        expect(await ids('admin')).toEqual([mine[type]]);
        expect(await ids('adminB')).toEqual([theirs[type]]);

        const p = await call(
          'adminB',
          'get',
          `/bank-files/preview?type=${type}&month=${month}`,
        );
        const body = p.body as PublicBankFilePreview;
        const file = (
          await call('adminB', 'post', '/bank-files', {
            type,
            month,
            expectedCount: body.count,
            expectedTotal: body.total,
          }).expect(201)
        ).body as PublicBankFile;
        const lines = await db.query<{
          factory_id: number;
          payment: string;
          payment_factory: number;
        }>(
          `SELECT l.factory_id, coalesce(l.settlement_id, l.payroll_run_id) AS payment,
                  coalesce(s.factory_id, r.factory_id) AS payment_factory
             FROM bank_payment_file_lines l
             LEFT JOIN settlements s ON s.id = l.settlement_id
             LEFT JOIN payroll_runs r ON r.id = l.payroll_run_id
            WHERE l.file_id = $1`,
          [file.id],
        );
        expect(lines.rows).toEqual([
          {
            factory_id: b.factory,
            payment: theirs[type],
            payment_factory: b.factory,
          },
        ]);
        // A's file of the same month has only A's payment
        const fileA = await created(month, type);
        expect(fileA.count).toBe(1);
      }
    } finally {
      await db.query(`DELETE FROM bank_file_settings WHERE factory_id = $1`, [
        b.factory,
      ]);
    }
  });

  it('keeps its own copy: later changes to the payee do not alter the file', async () => {
    const month = newMonth();
    await settlement(estates[0], month, '100.00');
    const file = await created(month);
    const first = await csvOf(file.id);
    await db.query(
      `UPDATE estates SET bank_account = '999999999', bank_name = 'Other' WHERE id = $1`,
      [estates[0]],
    );
    await db.query(
      `UPDATE tea_estate_owners SET name = name || ' X' WHERE id = (SELECT owner_id FROM estates WHERE id = $1)`,
      [estates[0]],
    );
    try {
      expect(await csvOf(file.id)).toBe(first);
    } finally {
      await db.query(
        `UPDATE estates SET bank_account = $2, bank_name = 'Example Bank' WHERE id = $1`,
        [estates[0], ACCOUNTS[0]],
      );
      await db.query(
        `UPDATE tea_estate_owners SET name = left(name, -2) WHERE id = (SELECT owner_id FROM estates WHERE id = $1)`,
        [estates[0]],
      );
    }
  });

  it('refuses to create when the payments changed since the screen showed them', async () => {
    const month = newMonth();
    await settlement(estates[0], month, '100.00');
    const send = (expectedCount: number, expectedTotal: number) =>
      call('admin', 'post', '/bank-files', {
        type: 'owners',
        month,
        expectedCount,
        expectedTotal,
      });
    expect((await send(1, 100.01)).status).toBe(409);
    expect((await send(2, 100)).status).toBe(409);
    expect((await send(1, 100)).status).toBe(201);
  });

  describe('two people at the same moment', () => {
    it('20 times: one file each time, never a 500', async () => {
      for (let i = 0; i < 20; i++) {
        const month = newMonth();
        const type = i % 2 ? 'staff' : 'owners';
        for (let k = 0; k < 3; k++) {
          if (type === 'owners') await settlement(estates[k], month, '250.50');
          else await payroll(employees[k], month);
        }
        const p = await preview(month, type);
        const body = {
          type,
          month,
          expectedCount: p.count,
          expectedTotal: p.total,
        };
        const both = await Promise.all([
          call('admin', 'post', '/bank-files', body),
          call('admin', 'post', '/bank-files', body),
        ]);
        expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
      }
      expect(await doublePaid()).toBe(0);
    });

    it('the database alone refuses it when the check in the code is skipped', async () => {
      const month = newMonth();
      await settlement(estates[0], month, '100.00');
      await settlement(estates[1], month, '200.00');
      const reader = app.get<BankPaymentsReader>(BankPaymentsReader);
      const real = reader.read.bind(reader) as BankPaymentsReader['read'];
      const spy = jest
        .spyOn(reader, 'read')
        .mockImplementation(async (m, factoryId, type, ofMonth) =>
          (await real(m, factoryId, type, ofMonth)).map((p) => ({
            ...p,
            inFile: null,
          })),
        );
      const body = {
        type: 'owners',
        month,
        expectedCount: 2,
        expectedTotal: 300,
      };
      await call('admin', 'post', '/bank-files', body).expect(201);
      const second = await call('admin', 'post', '/bank-files', body);
      spy.mockRestore();
      expect(second.status).toBe(409);
      expect(second.text).toMatch(/at the same moment/);
      expect(second.text).not.toMatch(/00\d{8}/);
      expect(await doublePaid()).toBe(0);
    });

    it('creating while payroll is processed: all of the month or nothing', async () => {
      for (let i = 0; i < 5; i++) {
        const month = newMonth();
        for (const e of employees) await payroll(e, month, 'Pending');
        const [process, file] = await Promise.all([
          call('admin', 'post', '/employees/payroll/process', {
            period: keyToLabel(month),
          }),
          call('admin', 'post', '/bank-files', {
            type: 'staff',
            month,
            expectedCount: 4,
            expectedTotal: 196000.2,
          }),
        ]);
        expect(process.status).toBeLessThan(300);
        expect([201, 409]).toContain(file.status);
      }
      expect(await doublePaid()).toBe(0);
    });

    it('creating while settlements are processed for real: all or nothing', async () => {
      // the seed's July 2026 deliveries; the start month is moved back for this test only
      const month = '2026-07';
      await call('admin', 'put', '/bank-files/settings', {
        startMonth: month,
        reason: 'test',
      }).expect(200);
      await db.query(
        `INSERT INTO transport_rates (effective_date, basis, rate, basis_confirmed, set_by, factory_id)
         VALUES ('2026-07-01', 'fixed_month', 500, true, 'bank-files test', 1)`,
      );
      const prepared = await call(
        'admin',
        'post',
        '/estates/settlements/prepare',
        { month },
      );
      expect(prepared.status).toBeLessThan(300);
      // the one estate whose July deliveries are all graded
      const draft = await db.query<{ net: string }>(
        `SELECT gross_amount - transport_cost - fertilizer_deduction - advance_deduction
                + adjustment_amount AS net
           FROM settlements WHERE period = 'July 2026' AND status = 'pending' AND estate_id = $1`,
        [estates[1]],
      );
      const [process, file] = await Promise.all([
        call('admin', 'post', '/estates/settlements/process', { month }),
        call('admin', 'post', '/bank-files', {
          type: 'owners',
          month,
          expectedCount: 1,
          expectedTotal: Number(draft.rows[0].net),
        }),
      ]);
      expect(process.status).toBeLessThan(300);
      expect([201, 409]).toContain(file.status);
      // whichever came first, the processed settlements can be in one file, and only one
      if (file.status === 409) await created(month);
      expect((await preview(month)).count).toBe(0);
      expect(await doublePaid()).toBe(0);
      await call('admin', 'put', '/bank-files/settings', {
        startMonth: '2030-01',
      }).expect(200);
    });

    it('creating while a bank account is edited: the old or the new one, never a mix or a 500', async () => {
      const estate = (
        await call('admin', 'get', `/estates/EST-000${estates[1]}`).expect(200)
      ).body as Record<string, unknown> & {
        bank: { bank: string; branch: string; account: string };
      };
      expect(estate.bank.account).toBe(ACCOUNTS[1]);
      for (let i = 0; i < 5; i++) {
        const month = newMonth();
        await settlement(estates[1], month, '100.00');
        const client = new Client({
          connectionString: process.env.DATABASE_URL,
        });
        await client.connect();
        const edit = async () => {
          await client.query('BEGIN');
          await client.query(
            `UPDATE estates SET bank_name = 'New Bank', bank_account = '0099887766' WHERE id = $1`,
            [estates[1]],
          );
          await client.query('SELECT pg_sleep(0.02)');
          await client.query('COMMIT');
        };
        const [, res] = await Promise.all([
          edit(),
          call('admin', 'post', '/bank-files', {
            type: 'owners',
            month,
            expectedCount: 1,
            expectedTotal: 100,
          }),
        ]);
        await client.end();
        expect(res.status).toBe(201);
        const line = await db.query<{ v: string }>(
          `SELECT bank_name || account_number AS v FROM bank_payment_file_lines WHERE file_id = $1`,
          [(res.body as PublicBankFile).id],
        );
        expect([`Example Bank${ACCOUNTS[1]}`, 'New Bank0099887766']).toContain(
          line.rows[0].v,
        );
        await db.query(
          `UPDATE estates SET bank_name = 'Example Bank', bank_account = $2 WHERE id = $1`,
          [estates[1], ACCOUNTS[1]],
        );
      }
    });

    it('creating while the same payment is left out: in the file or left out, never both', async () => {
      for (let i = 0; i < 10; i++) {
        const month = newMonth();
        const id = await settlement(estates[0], month, '100.00');
        const [file, out] = await Promise.all([
          call('admin', 'post', '/bank-files', {
            type: 'owners',
            month,
            expectedCount: 1,
            expectedTotal: 100,
          }),
          call('admin', 'post', '/bank-files/left-out', {
            type: 'owners',
            id,
            reason: 'on_hold',
          }),
        ]);
        expect([
          [201, 409],
          [409, 204],
        ]).toContainEqual([file.status, out.status]);
      }
    });
  });

  describe('leaving a payment out', () => {
    it('stays out of the next file until it is put back; both are audited', async () => {
      const month = newMonth();
      const kept = await settlement(estates[0], month, '100.00');
      const held = await settlement(estates[1], month, '40.00');
      const leave = (over: object = {}) =>
        call('admin', 'post', '/bank-files/left-out', {
          type: 'owners',
          id: held,
          reason: 'paid_another_way',
          note: 'cheque handed over',
          ...over,
        });
      await leave({ reason: 'other', note: '' }).expect(400);
      await leave({ reason: 'nope' }).expect(400);
      const withAccount = await leave({ note: `paid into 0022-334 455` });
      expect(withAccount.status).toBe(400);
      expect(withAccount.text).toMatch(/leave the account number out/);
      await leave().expect(204);
      await leave().expect(409);

      const first = await created(month);
      expect(first).toMatchObject({ count: 1, total: 100 });
      const detail = (
        await call('admin', 'get', `/bank-files/${first.id}`).expect(200)
      ).body as PublicBankFileDetail;
      expect(detail.leftOut).toEqual([
        {
          name: expect.any(String) as string,
          amount: 40,
          reason: 'Already paid another way: cheque handed over',
        },
      ]);

      // a second file for the month: the payment is still out
      let p = await preview(month);
      expect(p.count).toBe(0);
      const row = p.leftOut.find((x) => x.id === held)!;
      expect(row.byHand).toMatchObject({ by: 'A. Bandara' });
      // a payment already in a file can't be left out
      await leave({ id: kept }).expect(409);

      await call(
        'admin',
        'post',
        `/bank-files/left-out/${row.byHand!.id}/put-back`,
      ).expect(204);
      await call(
        'admin',
        'post',
        `/bank-files/left-out/${row.byHand!.id}/put-back`,
      ).expect(409);
      p = await preview(month);
      expect(p.payments.map((x) => x.id)).toEqual([held]);

      const audit = await db.query(
        `SELECT action, details, reason FROM audit_logs WHERE record = $1 ORDER BY id`,
        [held],
      );
      expect(audit.rows).toEqual([
        {
          action: 'Left a payment out of bank files',
          details: null,
          reason: 'Already paid another way: cheque handed over',
        },
        {
          action: 'Put a payment back for bank files',
          details:
            'Was left out by A. Bandara: Already paid another way: cheque handed over',
          reason: null,
        },
      ]);
    });
  });

  describe('how a payslip was going to be paid', () => {
    const process = (month: string) =>
      call('admin', 'post', '/employees/payroll/process', {
        period: keyToLabel(month),
      });
    /** Changes how someone is paid the way the portal does: the employee form. */
    const payBy = async (
      employeeId: number,
      paymentMethod: 'bank' | 'cash',
    ) => {
      const e = await db.query<Record<string, unknown>>(
        `SELECT name, nic, dob::text, contact, address, role, department, hire_date::text AS "hireDate",
                employment_type AS "employmentType", has_login AS "hasLogin",
                bank_name AS bank, bank_branch AS branch, bank_account AS account
           FROM employees WHERE id = $1`,
        [employeeId],
      );
      await call('admin', 'put', `/employees/EMP-000${employeeId}`, {
        ...e.rows[0],
        paymentMethod,
      }).expect(200);
    };
    const methodOf = async (id: string) =>
      (
        await db.query<{ m: string | null }>(
          'SELECT payout_method AS m FROM payroll_runs WHERE id = $1',
          [id],
        )
      ).rows[0].m;

    it('someone who moves from cash to bank is never paid again for an old cash payslip', async () => {
      const person = employees[0];
      const cashMonth = newMonth();
      const bankMonth = newMonth();
      await payBy(person, 'cash');
      const old = await payroll(person, cashMonth, 'Pending');
      expect(await methodOf(old)).toBeNull();
      expect((await process(cashMonth)).status).toBeLessThan(300);
      expect(await methodOf(old)).toBe('cash');

      await payBy(person, 'bank');

      // the old payslip still says cash, on the row and in the Payroll list
      expect(await methodOf(old)).toBe('cash');
      const list = await call(
        'admin',
        'get',
        `/employees/payroll/month?month=${cashMonth}`,
      );
      expect(list.status).toBe(200);
      expect(
        (list.body as { rows: { id: string; paymentMethod: string }[] }).rows,
      ).toMatchObject([{ id: old, paymentMethod: 'cash' }]);
      // it goes into no file, and nobody can add it by hand
      const p = await preview(cashMonth, 'staff');
      expect(p.payments).toEqual([]);
      expect(p.leftOut).toMatchObject([
        { id: old, code: 'method_changed', addByHand: null },
      ]);
      const add = await call('admin', 'post', '/bank-files/added', {
        type: 'staff',
        id: old,
        reason: 'Paid by bank now',
      });
      expect(add.status).toBe(409);
      expect(add.text).toMatch(/changed from cash to bank/);
      expect((await create(cashMonth, 'staff')).status).toBe(400); // nothing to put in
      const forced = await call('admin', 'post', '/bank-files', {
        type: 'staff',
        month: cashMonth,
        expectedCount: 1,
        expectedTotal: 49000.05,
      });
      expect(forced.status).toBe(409);

      // the next month is processed as bank, and that one goes in
      const next = await payroll(person, bankMonth, 'Pending');
      expect((await process(bankMonth)).status).toBeLessThan(300);
      expect(await methodOf(next)).toBe('bank');
      const file = await created(bankMonth, 'staff');
      const lines = await db.query<{ id: string }>(
        'SELECT payroll_run_id AS id FROM bank_payment_file_lines WHERE file_id = $1',
        [file.id],
      );
      expect(lines.rows).toEqual([{ id: next }]);
    });

    it('only the row being processed gets a method: older rows stay empty', async () => {
      const month = newMonth();
      const old = await payroll(employees[1], month, 'Processed', null);
      const now = await payroll(employees[2], month, 'Pending');
      expect((await process(month)).status).toBeLessThan(300);
      expect([await methodOf(old), await methodOf(now)]).toEqual([
        null,
        'bank',
      ]);
    });
  });

  describe('a payment whose method was not recorded', () => {
    const add = (
      id: string,
      type = 'staff',
      reason = 'Checked the cash book: not paid yet',
      as = 'admin',
    ) => call(as, 'post', '/bank-files/added', { type, id, reason });

    it('stays out until it is added by hand; add and undo are audited', async () => {
      const month = newMonth();
      const old = await payroll(employees[0], month, 'Processed', null);
      const good = await payroll(employees[1], month);
      let p = await preview(month, 'staff');
      expect(p.payments.map((x) => x.id)).toEqual([good]);
      expect(p.leftOut).toMatchObject([
        {
          id: old,
          reason: 'Payment method was not recorded',
          addByHand: { allowed: true, why: null },
        },
      ]);

      await add(old, 'staff', ' ').expect(400);
      const withAccount = await add(old, 'staff', 'send to 0011 223 344');
      expect(withAccount.status).toBe(400);
      expect(withAccount.text).toMatch(/leave the account number out/);
      await add(good).expect(409); // already goes in
      await add('BFP-none').expect(404);
      await add(old).expect(204);
      await add(old).expect(409);
      await call('admin', 'post', '/bank-files/left-out', {
        type: 'staff',
        id: old,
        reason: 'on_hold',
      }).expect(409);

      p = await preview(month, 'staff');
      const mine = p.payments.find((x) => x.id === old)!;
      expect(mine.added).toMatchObject({
        by: 'A. Bandara',
        reason: 'Checked the cash book: not paid yet',
      });
      const undo = () =>
        call('admin', 'post', `/bank-files/added/${mine.added!.id}/undo`);
      await undo().expect(204);
      await undo().expect(409);
      expect((await preview(month, 'staff')).count).toBe(1);

      // added again and put in a file: it can't be undone any more
      await add(old).expect(204);
      const file = await created(month, 'staff');
      expect(file.count).toBe(2);
      const open = await db.query<{ id: number }>(
        `SELECT id FROM bank_payment_choices WHERE payroll_run_id = $1 AND undone_at IS NULL`,
        [old],
      );
      await call(
        'admin',
        'post',
        `/bank-files/added/${open.rows[0].id}/undo`,
      ).expect(409);
      // the row itself still says nothing was recorded
      const row = await db.query(
        'SELECT payout_method FROM payroll_runs WHERE id = $1',
        [old],
      );
      expect(row.rows).toEqual([{ payout_method: null }]);

      const audit = await db.query(
        `SELECT action, details, reason FROM audit_logs WHERE record = $1 ORDER BY id`,
        [old],
      );
      const addEntry = {
        action: 'Added a payment to bank files by hand',
        details: 'Its payment method was not recorded',
        reason: 'Checked the cash book: not paid yet',
      };
      expect(audit.rows).toEqual([
        addEntry,
        {
          action: 'Took back a payment added by hand',
          details:
            'Was added by A. Bandara: Checked the cash book: not paid yet',
          reason: null,
        },
        addEntry,
      ]);
    });

    it('works the same for settlements from before the generator', async () => {
      const month = newMonth();
      const old = await settlement(estates[0], month, '75.00', {
        method: null,
      });
      expect((await preview(month)).leftOut).toMatchObject([
        { id: old, code: 'not_recorded' },
      ]);
      await add(old, 'owners').expect(204);
      expect(await created(month)).toMatchObject({ count: 1, total: 75 });
    });

    it('adding answers only the missing method: the other rules still apply', async () => {
      const month = newMonth();
      const zero = await settlement(estates[0], month, '0.00', {
        method: null,
      });
      const noDetails = await settlement(5, month, '70.00', { method: null });
      expect((await preview(month)).leftOut.map((x) => x.addByHand)).toEqual(
        expect.arrayContaining([
          { allowed: false, why: 'Nothing to pay (Rs. 0 or less)' },
          {
            allowed: false,
            why: expect.stringMatching(/^Missing bank details/) as string,
          },
        ]),
      );
      await add(zero, 'owners').expect(409);
      await add(noDetails, 'owners').expect(409);
    });

    it('two people adding it at once: one of them, 10 times', async () => {
      for (let i = 0; i < 10; i++) {
        const id = await payroll(employees[0], newMonth(), 'Processed', null);
        const both = await Promise.all([add(id), add(id)]);
        expect(both.map((r) => r.status).sort()).toEqual([204, 409]);
      }
    });

    it('adding or undoing while a file is made: the file is exactly what the screen showed', async () => {
      for (let i = 0; i < 10; i++) {
        const month = newMonth();
        await payroll(employees[1], month);
        const old = await payroll(employees[0], month, 'Processed', null);
        const make = (expectedCount: number, expectedTotal: number) =>
          call('admin', 'post', '/bank-files', {
            type: 'staff',
            month,
            expectedCount,
            expectedTotal,
          });
        if (i % 2) {
          const [file, added] = await Promise.all([
            make(1, 49000.05),
            add(old),
          ]);
          expect(added.status).toBe(204);
          expect([201, 409]).toContain(file.status);
          if (file.status === 201) {
            expect((file.body as PublicBankFile).count).toBe(1);
          }
        } else {
          await add(old).expect(204);
          const { added } = (await preview(month, 'staff')).payments.find(
            (x) => x.id === old,
          )!;
          const [file, undone] = await Promise.all([
            make(2, 98000.1),
            call('admin', 'post', `/bank-files/added/${added!.id}/undo`),
          ]);
          // in the file, or taken back: never both
          expect([
            [201, 409],
            [409, 204],
          ]).toContainEqual([file.status, undone.status]);
        }
      }
      expect(await doublePaid()).toBe(0);
    });

    it('nothing is added when its audit entry fails', async () => {
      const id = await payroll(employees[0], newMonth(), 'Processed', null);
      await db.query(
        `ALTER TABLE audit_logs ADD CONSTRAINT bft_no_add CHECK (action <> 'Added a payment to bank files by hand') NOT VALID`,
      );
      const res = await add(id);
      await db.query('ALTER TABLE audit_logs DROP CONSTRAINT bft_no_add');
      expect(res.status).toBe(500);
      const rows = await db.query(
        'SELECT 1 FROM bank_payment_choices WHERE payroll_run_id = $1',
        [id],
      );
      expect(rows.rows).toEqual([]);
    });
  });

  describe('who may do what', () => {
    it('Manager: sees and decides; Officer: nothing', async () => {
      const month = newMonth();
      await settlement(estates[0], month, '100.00');
      const file = await created(month);
      const id = file.id;
      const body = {
        type: 'owners',
        month,
        expectedCount: 1,
        expectedTotal: 100,
      };
      const steps: Array<[Method, string, object?]> = [
        ['get', '/bank-files'],
        ['get', `/bank-files/${id}`],
        ['get', '/bank-files/settings'],
        ['get', `/bank-files/preview?type=owners&month=${month}`],
        ['post', '/bank-files', body],
        ['post', `/bank-files/${id}/download`, { format: 'csv' }],
        ['post', `/bank-files/${id}/cancel-request`, { reason: 'x' }],
        [
          'post',
          '/bank-files/left-out',
          { type: 'owners', id: 'BFT-1', reason: 'on_hold' },
        ],
        ['put', '/bank-files/settings', { startMonth: '2030-05' }],
        [
          'post',
          '/bank-files/added',
          { type: 'owners', id: 'BFT-1', reason: 'x' },
        ],
        ['post', '/bank-files/added/1/undo'],
      ];
      const status = async (as: string) => {
        const out: number[] = [];
        for (const s of steps) out.push((await call(as, ...s)).status);
        return out;
      };
      expect(await status('officer')).toEqual(steps.map(() => 403));
      expect(await status('manager')).toEqual([
        ...[200, 200, 200],
        ...[403, 403, 403, 403, 403, 403, 403, 403],
      ]);
      const seen = await call('manager', 'get', `/bank-files/${id}`);
      expect(seen.text).toContain('••••3344');
      expect(seen.text).not.toContain(ACCOUNTS[0]);
    });

    it('cancelling: the one who asked can never confirm, even with the permission', async () => {
      const month = newMonth();
      await settlement(estates[0], month, '100.00');
      const { id } = await created(month);
      const ask = (as: string) =>
        call(as, 'post', `/bank-files/${id}/cancel-request`, {
          reason: 'Wrong amounts',
        });
      const confirm = (as: string) =>
        call(as, 'post', `/bank-files/${id}/cancel-confirm`);

      await confirm('manager').expect(409); // nobody asked
      await call('admin', 'post', `/bank-files/${id}/cancel-request`, {
        reason: ' ',
      }).expect(400);
      await ask('admin').expect(200);
      await ask('admin').expect(409);
      await confirm('admin').expect(403); // the Administrator can't, by permission

      // even with the permission, the person who asked is refused
      await db.query(
        `UPDATE role_permissions SET level = 'approve' WHERE factory_id = 1 AND role = 'Administrator' AND module = 'bankFilesCancel'`,
      );
      const self = await confirm('admin');
      await db.query(
        `UPDATE role_permissions SET level = 'view' WHERE factory_id = 1 AND role = 'Administrator' AND module = 'bankFilesCancel'`,
      );
      expect(self.status).toBe(403);
      expect(self.text).toMatch(/someone else has to decide/);
      // and so does the database
      await expect(
        db.query(
          `UPDATE bank_payment_files SET status = 'cancelled',
                  cancel_decided_by_user_id = cancel_requested_by_user_id WHERE id = $1`,
          [id],
        ),
      ).rejects.toThrow(/two_people_check/);

      // while it waits: no download, its payments stay locked in, and a Manager can confirm
      await call('admin', 'post', `/bank-files/${id}/download`, {
        format: 'csv',
      }).expect(409);
      expect((await preview(month)).count).toBe(0);
      const waiting = (await call('admin', 'get', `/bank-files/${id}`))
        .body as PublicBankFileDetail;
      expect(waiting).toMatchObject({
        status: 'cancel_requested',
        confirmers: 1,
        cancel: { requestedByMe: true },
      });

      // refused: back to normal
      await call('manager', 'post', `/bank-files/${id}/cancel-refuse`, {
        reason: 'The amounts are right',
      }).expect(200);
      await csvOf(id);

      // asked again and confirmed: only now can the payment go into a new file
      await ask('admin').expect(200);
      const both = await Promise.all([confirm('manager'), confirm('manager')]);
      expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
      await call('admin', 'post', `/bank-files/${id}/download`, {
        format: 'xlsx',
      }).expect(409);
      expect(await preview(month)).toMatchObject({ count: 1, total: 100 });
      const next = await created(month);
      expect(next.id).not.toBe(id);
      expect(await doublePaid()).toBe(0);

      const inbox = await db.query(
        `SELECT u.role, n.type, count(*)::int AS n FROM notifications n JOIN users u ON u.id = n.user_id
          WHERE n.reference_key = $1 AND n.reference_type = 'bank_file' GROUP BY 1, 2 ORDER BY 1`,
        [String(id)],
      );
      expect(inbox.rows).toEqual([
        { role: 'factory_admin', type: 'bank_file_cancel_decided', n: 2 },
        { role: 'factory_manager', type: 'bank_file_cancel_requested', n: 2 },
      ]);
    });
  });

  it('a file whose lines were tampered with is not downloaded', async () => {
    const month = newMonth();
    await settlement(estates[0], month, '100.00');
    const { id } = await created(month);
    await db.query(
      `UPDATE bank_payment_file_lines SET amount = 900 WHERE file_id = $1`,
      [id],
    );
    await call('admin', 'post', `/bank-files/${id}/download`, {
      format: 'csv',
    }).expect(409);
  });

  it('nothing is created when its audit entry fails, and the error hides the row', async () => {
    const month = newMonth();
    await settlement(estates[0], month, '100.00');
    const count = async () =>
      (await db.query('SELECT count(*)::int AS n FROM bank_payment_files'))
        .rows as unknown;
    const before = await count();
    await db.query(
      `ALTER TABLE audit_logs ADD CONSTRAINT bft_no_bank CHECK (action <> 'Created bank payment file') NOT VALID`,
    );
    const res = await create(month);
    await db.query('ALTER TABLE audit_logs DROP CONSTRAINT bft_no_bank');
    expect(res.status).toBe(500);
    expect(res.text).toMatch(/nothing was changed/);
    expect(await count()).toEqual(before);

    // a failed line insert carries the account number in its error: none of it gets out
    await db.query(
      `ALTER TABLE bank_payment_file_lines ADD CONSTRAINT bft_no_line CHECK (amount <> 100) NOT VALID`,
    );
    const line = await create(month);
    await db.query(
      'ALTER TABLE bank_payment_file_lines DROP CONSTRAINT bft_no_line',
    );
    expect(line.status).toBe(500);
    expect(line.text).not.toContain(ACCOUNTS[0]);
    expect(logged.join('\n')).toMatch(/Bank file create failed.*bft_no_line/);
  });

  it('downloads both formats, not cached, and records each one', async () => {
    const month = newMonth();
    await settlement(estates[0], month, '100.00');
    const { id, number } = await created(month);
    for (const format of ['csv', 'xlsx']) {
      const res = await call('admin', 'post', `/bank-files/${id}/download`, {
        format,
      }).expect(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['content-disposition']).toBe(
        `attachment; filename="bank-payments-owners-${month}-${number}.${format}"`,
      );
    }
    const detail = (await call('admin', 'get', `/bank-files/${id}`))
      .body as PublicBankFileDetail;
    expect(detail.downloads).toMatchObject({ count: 2, lastBy: 'A. Bandara' });
    const audit = await db.query<{ details: string }>(
      `SELECT details FROM audit_logs WHERE record = $1 ORDER BY id`,
      [number],
    );
    expect(audit.rows.map((r) => r.details)).toEqual([
      `Estate owners, ${keyToLabel(month)} · 1 payment(s) · Rs. 100.00`,
      `Estate owners, ${keyToLabel(month)} · 1 payment(s) · Rs. 100.00 · CSV`,
      `Estate owners, ${keyToLabel(month)} · 1 payment(s) · Rs. 100.00 · Excel`,
    ]);
  });

  it('no full account number in the audit log, the inbox or the app log', async () => {
    await cancel((await created(await withOnePayment())).id);
    const text = await db.query<{ t: string }>(
      `SELECT coalesce(string_agg(a::text, ' '), '') AS t FROM audit_logs a
       UNION ALL SELECT coalesce(string_agg(n::text, ' '), '') FROM notifications n
       UNION ALL SELECT coalesce(string_agg(l::text, ' '), '') FROM bank_payment_choices l
       UNION ALL SELECT coalesce(string_agg(f::text, ' '), '') FROM bank_payment_files f`,
    );
    const everything = [...text.rows.map((r) => r.t), ...logged].join('\n');
    expect(everything.length).toBeGreaterThan(1000);
    for (const a of [...ACCOUNTS, '0099887766']) {
      expect(everything).not.toContain(a);
    }
  });

  const withOnePayment = async () => {
    const month = newMonth();
    await settlement(estates[0], month, '100.00');
    return month;
  };
});
