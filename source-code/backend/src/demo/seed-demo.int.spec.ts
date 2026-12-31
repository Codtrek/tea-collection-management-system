import * as bcrypt from 'bcrypt';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Client } from 'pg';
import { DataSource, QueryRunner } from 'typeorm';
import { AgentDirectoryService } from '../dispatch/agent-directory.service';
import { CollectionAgentEntity } from '../dispatch/collection-agent.entity';
import { RouteAssignmentEntity } from '../dispatch/route-assignment.entity';
import { RouteResolverService } from '../dispatch/route-resolver.service';
import { FactorySettingEntity } from '../admin/factory-setting.entity';
import { RouteEntity } from '../estates/route.entity';
import { User } from '../users/user.entity';
import { AdvanceRecoveryEntity } from '../employees/advance-recovery.entity';
import { EmployeeAttendanceEntity } from '../employees/employee-attendance.entity';
import { EmployeeRoutesService } from '../employees/employee-routes.service';
import { EmployeeEntity } from '../employees/employee.entity';
import { EmployeesService } from '../employees/employees.service';
import { PayRateEntity } from '../employees/pay-rate.entity';
import { PayRatesService } from '../employees/pay-rates.service';
import { PayrollRunEntity } from '../employees/payroll-run.entity';
import { PayrollSettingsService } from '../employees/payroll-settings.service';
import { PayrollViewService } from '../employees/payroll-view.service';
import { SalaryAdvanceEntity } from '../employees/salary-advance.entity';
import { assertLocalDatabaseUrl } from '../local-db-guard';
import { DEMO_SPARE_AGENT } from './demo-plan';
import {
  DEMO_NO_BANK_ESTATE,
  DEMO_NO_BANK_STAFF,
  reset,
  seed,
} from './seed-demo';
import { BUNDLED_HOLIDAYS, importHolidays } from './seed-holidays';
import {
  SECOND_FACTORY_MARKER,
  seedSecondFactory,
} from './seed-second-factory';
import { seededFactoryId, stampSeededRows } from './stamp-factory';

/*
  seed:demo → generate this month's payroll → seed:demo:reset, against a real database
  (#149 follow-up). The spare agent is an Active employee, so payroll writes a row for him; reset
  must clear it while it is Pending, refuse (naming the month) once it is Processed, and leave
  everyone else's payroll month as it was. Opt-in. Each test runs in one transaction that is
  ROLLED BACK, so the database is left as it was — still, point it at a throwaway database that
  has had `migration:run` and `seed` but not `seed:demo` (the holidays seed:demo needs are added
  inside the transaction, from the same file as `seed:holidays`):

    DEMO_RESET_CHECK_URL=postgresql://tea@localhost:5433/<throwaway> npx jest seed-demo.int

  The tests seed the way `npm run seed:demo` does: seed(), then stampSeededRows() gives the rows
  their factory. seed() alone leaves the spare agent's HR row without one, so factory 1's payroll
  would never include him.

  seed:demo writes about 2,900 rows one by one (8–10 s here), so the tests get a longer timeout.
*/
const URL = process.env.DEMO_RESET_CHECK_URL;
const SLOW = 120_000;

const entityGlob = join(__dirname, '..', '**', '*.entity.ts');
const DEV_PASSWORD = /^const DEV_PASSWORD = '(.*)';$/m.exec(
  readFileSync(join(__dirname, '..', 'seed.ts'), 'utf8'),
)?.[1];

const now = new Date();
const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
const period = now.toLocaleString('en-US', { month: 'long', year: 'numeric' });
const actor = {
  name: 'Demo reset check',
  role: 'admin',
  factoryId: 1, // the seeded factory
} as never;

async function counts(qr: QueryRunner): Promise<Record<string, number>> {
  const tables = (await qr.query(
    `SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
        AND table_name NOT IN ('migrations', 'demo_seed_rows') ORDER BY 1`,
  )) as { table_name: string }[];
  const out: Record<string, number> = {};
  for (const { table_name } of tables) {
    const [{ n }] = (await qr.query(
      `SELECT count(*)::int AS n FROM "${table_name}"`,
    )) as { n: number }[];
    out[table_name] = n;
  }
  return out;
}

(URL ? describe : describe.skip)(
  'seed:demo reset with the spare in payroll',
  () => {
    jest.setTimeout(SLOW);
    let ds: DataSource;
    let qr: QueryRunner;
    let db: Client;
    let employees: EmployeesService;
    let payrollView: PayrollViewService;

    beforeAll(async () => {
      assertLocalDatabaseUrl(URL);
      ds = new DataSource({
        type: 'postgres',
        url: URL,
        entities: [entityGlob],
      });
      await ds.initialize();
      const [{ demo }] = await ds.query<{ demo: boolean }[]>(
        `SELECT to_regclass('demo_seed_rows') IS NOT NULL AS demo`,
      );
      if (demo)
        throw new Error(
          'This database already has seed:demo data. Use a throwaway one with only migration:run + seed.',
        );
    });
    afterAll(() => ds?.destroy());

    beforeEach(async () => {
      jest.spyOn(console, 'log').mockImplementation(() => undefined);
      qr = ds.createQueryRunner();
      await qr.connect();
      await qr.startTransaction();
      // the scripts take a pg client; this one is inside the same transaction
      db = await (qr.connect() as Promise<Client>);
      // seed:demo needs a Poya or public holiday each month; a migrate + seed database has none
      await importHolidays(db, readFileSync(BUNDLED_HOLIDAYS, 'utf8'));
      const repo = <T extends object>(e: new () => T) =>
        qr.manager.getRepository<T>(e);
      const employeeRoutes = new EmployeeRoutesService(
        new AgentDirectoryService(
          repo(CollectionAgentEntity),
          repo(EmployeeEntity),
          repo(User),
        ),
        new RouteResolverService(repo(RouteAssignmentEntity)),
        repo(RouteEntity),
      );
      employees = new EmployeesService(
        repo(EmployeeEntity),
        repo(EmployeeAttendanceEntity),
        repo(SalaryAdvanceEntity),
        repo(PayrollRunEntity),
        // money writes audit fail-closed inside their transaction (recordOrThrow, #183)
        {
          record: () => Promise.resolve(),
          recordOrThrow: () => Promise.resolve(),
        } as never,
        {} as never,
        repo(AdvanceRecoveryEntity),
        new PayrollSettingsService(repo(FactorySettingEntity)),
        new PayRatesService(
          repo(PayRateEntity),
          repo(EmployeeEntity),
          {} as never,
        ),
      );
      payrollView = new PayrollViewService(
        repo(PayrollRunEntity),
        repo(EmployeeEntity),
        repo(SalaryAdvanceEntity),
        repo(AdvanceRecoveryEntity),
        employeeRoutes,
      );
    });
    afterEach(async () => {
      await qr.rollbackTransaction();
      await qr.release();
      jest.restoreAllMocks();
    });

    /** What `npm run seed:demo` does (main() in seed-demo.ts), inside the test's transaction. */
    const seedLikeTheScript = async () => {
      await seed(db);
      await stampSeededRows(db, await seededFactoryId(db));
    };

    const spareIds = async () =>
      (await qr.query(
        `SELECT u.id AS "user", u.password_hash AS hash, e.id AS employee
         FROM users u LEFT JOIN employees e ON e.user_id = u.id WHERE u.phone = $1`,
        [DEMO_SPARE_AGENT.phone],
      )) as { user: number; hash: string; employee: number | null }[];

    const bankFacts = async () =>
      (await qr.query(
        `SELECT id, name, bank_name, bank_branch, bank_account FROM employees ORDER BY id`,
      )) as { id: number; name: string; bank_account: string | null }[];

    it('gives demo estates and staff fake bank details, leaving one of each, and reset puts the staff back', async () => {
      const before = await bankFacts();
      await seedLikeTheScript();
      const during = await bankFacts();
      const changed = during.filter(
        (e, i) => before[i] && e.bank_account !== before[i].bank_account,
      );
      expect(changed.length).toBeGreaterThan(0);
      expect(
        changed.every((e) => /^0{6}\d{6}$/.test(e.bank_account ?? '')),
      ).toBe(true);
      expect(changed.map((e) => e.name)).not.toContain(DEMO_NO_BANK_STAFF);
      const estates = (await qr.query(
        `SELECT name, bank_account FROM estates WHERE name LIKE '%(demo)' AND route_id IS NOT NULL`,
      )) as { name: string; bank_account: string | null }[];
      expect(estates.filter((e) => !e.bank_account).map((e) => e.name)).toEqual(
        [DEMO_NO_BANK_ESTATE],
      );
      const [{ n: rates }] = (await qr.query(
        `SELECT count(*)::int AS n FROM transport_rates WHERE basis = 'fixed_month' AND cancelled_at IS NULL AND effective_date = '2026-08-01'`,
      )) as { n: number }[];
      expect(rates).toBe(1);

      await reset(db);
      expect(await bankFacts()).toEqual(before);
    });

    it('clears his Pending payroll row; everyone else’s month is unchanged', async () => {
      const before = await counts(qr);
      await seedLikeTheScript();

      const [spare] = await spareIds();
      expect(spare.employee).not.toBeNull();
      // nobody can sign in as him: a random password, not the dev one
      expect(DEV_PASSWORD).toBeTruthy();
      expect(await bcrypt.compare(DEV_PASSWORD!, spare.hash)).toBe(false);

      const generated = await employees.generatePayroll({ period }, actor);
      expect(generated.map((r) => r.employeeName)).toContain(
        DEMO_SPARE_AGENT.name,
      );
      const monthBefore = await payrollView.month(
        { month, limit: 1000 },
        1,
        now,
      );
      expect(
        monthBefore.rows.some((r) => r.employeeName === DEMO_SPARE_AGENT.name),
      ).toBe(true);

      await reset(db);

      const monthAfter = await payrollView.month(
        { month, limit: 1000 },
        1,
        now,
      );
      const others = monthBefore.rows.filter(
        (r) => r.employeeName !== DEMO_SPARE_AGENT.name,
      );
      // the same rows and money for everyone else; only their route chips lose the demo routes
      // that reset removed (N. Perera and D. Silva drive Route 6 / 7 (demo)), and the agents'
      // live "no bank details" flag is back, because reset put their (empty) bank details back
      // — checked on its own in the test above
      const withoutRoutes = (rows: typeof others) =>
        rows.map((r) => ({
          ...r,
          routes: undefined,
          problems: { ...r.problems, noBank: undefined },
        }));
      expect(withoutRoutes(monthAfter.rows)).toEqual(withoutRoutes(others));
      expect(monthAfter.summary.employees).toBe(
        monthBefore.summary.employees - 1,
      );
      expect(monthAfter.summary.net).toBe(monthBefore.summary.net);
      expect(monthAfter.summary.prev).toEqual(monthBefore.summary.prev);

      expect(await spareIds()).toEqual([]);
      expect(
        await qr.query(
          `SELECT 1 FROM employees WHERE name = $1 UNION ALL
         SELECT 1 FROM factory_employees fe JOIN users u ON u.id = fe.user_id WHERE u.phone = $2`,
          [DEMO_SPARE_AGENT.name, DEMO_SPARE_AGENT.phone],
        ),
      ).toEqual([]);

      // every table is back to its count before seed:demo, except the payroll this test
      // generated for the real employees (and the advance recoveries it reserved)
      const after = await counts(qr);
      const changed = Object.keys(after).filter((t) => after[t] !== before[t]);
      expect(
        changed.filter(
          (t) => !['payroll_runs', 'advance_recoveries'].includes(t),
        ),
      ).toEqual([]);
      expect(after.payroll_runs - before.payroll_runs).toBe(others.length);
    });

    it('refuses, naming the month, when his row is Processed — and deletes nothing', async () => {
      await seedLikeTheScript();
      await employees.generatePayroll({ period }, actor);
      const [spare] = await spareIds();
      await qr.query(
        `UPDATE payroll_runs SET status = 'Processed' WHERE employee_id = $1`,
        [spare.employee],
      );
      const registered = async () =>
        (
          (await qr.query(`SELECT count(*)::int AS n FROM demo_seed_rows`)) as {
            n: number;
          }[]
        )[0].n;
      const rows = await registered();

      await expect(reset(db)).rejects.toThrow(
        new RegExp(`processed payroll for ${period}`),
      );
      expect(await registered()).toBe(rows);
      expect(await spareIds()).toHaveLength(1);

      // back to Pending → reset goes through
      await qr.query(
        `UPDATE payroll_runs SET status = 'Pending' WHERE employee_id = $1`,
        [spare.employee],
      );
      await reset(db);
      expect(await spareIds()).toEqual([]);
    });

    it('leaves another factory alone: the same demo estates and owners when seed:second-factory ran first', async () => {
      const demoEstates = async () =>
        (await qr.query(
          `SELECT e.name, o.name AS owner, r.name AS route, r.factory_id AS factory
             FROM estates e JOIN tea_estate_owners o ON o.id = e.owner_id
             LEFT JOIN routes r ON r.id = e.route_id
            WHERE e.name LIKE '%(demo)' ORDER BY e.name, r.name`,
        )) as {
          name: string;
          owner: string;
          route: string | null;
          factory: number | null;
        }[];
      const onRoutesOf = async (factoryId: number) =>
        (
          (await qr.query(
            `SELECT (SELECT count(*) FROM estates e JOIN routes r ON r.id = e.route_id WHERE r.factory_id = $1)::int
                  + (SELECT count(*) FROM tea_collection_records t JOIN routes r ON r.id = t.route_id WHERE r.factory_id = $1)::int
                  + (SELECT count(*) FROM route_assignments WHERE factory_id = $1)::int AS n`,
            [factoryId],
          )) as { n: number }[]
        )[0].n;

      await qr.query('SAVEPOINT without_b');
      await seedLikeTheScript();
      const without = await demoEstates();
      await qr.query('ROLLBACK TO SAVEPOINT without_b');

      const factoryB = await seedSecondFactory(db);
      const bBefore = await onRoutesOf(factoryB);
      await seedLikeTheScript();
      const withB = await demoEstates();

      expect(without.length).toBeGreaterThan(0);
      expect(withB.filter((e) => e.name.includes('undefined'))).toEqual([]);
      expect(withB.filter((e) => e.factory === factoryB)).toEqual([]);
      expect(withB.map((e) => e.owner)).not.toContain(
        `${SECOND_FACTORY_MARKER} Owner`,
      );
      expect(withB).toEqual(without);
      // nothing new on factory B's route: no demo estates, deliveries or agent assignments
      expect(await onRoutesOf(factoryB)).toBe(bBefore);
    });
  },
);
