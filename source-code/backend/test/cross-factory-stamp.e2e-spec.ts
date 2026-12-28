import { DataSource, type QueryRunner } from 'typeorm';
import { FactoryStampSubscriber } from '../src/common/factory-stamp.subscriber';
import {
  factoryScopeStorage,
  type FactoryScopeContext,
} from '../src/auth/factory-scope';
import {
  SECOND_FACTORY_NAME,
  SECOND_FACTORY_USERS,
} from '../src/demo/seed-second-factory';
import { assertLocalDatabaseUrl } from '../src/local-db-guard';
import { AuditLogEntity } from '../src/audit/audit-log.entity';
import { EmployeeAttendanceEntity } from '../src/employees/employee-attendance.entity';
import { FertilizerBatchEntity } from '../src/fertilizer/fertilizer-batch.entity';
import { StockMovementEntity } from '../src/fertilizer/stock-movement.entity';
import { HolidayEntity } from '../src/holidays/holiday.entity';

/**
 * New records get their factory on a real database (multi-factory separation, step 1), through
 * TypeORM's `save()` and `insert()`. Same setup as cross-factory.e2e-spec.ts. Everything runs in
 * one transaction that is rolled back.
 */
describe('new records are stamped with their factory', () => {
  let ds: DataSource;
  let run: QueryRunner;
  let factoryB: number;
  let staffOfB: number;
  let employeeOfB: number;

  beforeAll(async () => {
    assertLocalDatabaseUrl(process.env.DATABASE_URL);
    ds = await new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: [`${__dirname}/../src/**/*.entity.ts`],
    }).initialize();
    new FactoryStampSubscriber(ds);
    run = ds.createQueryRunner();
    await run.startTransaction();
    const [b] = (await run.query(
      `SELECT f.id, u.id AS staff,
              (SELECT e.id FROM employees e JOIN users a ON a.id = e.user_id WHERE a.phone = $3) AS employee
         FROM factories f, users u WHERE f.name = $1 AND u.phone = $2`,
      [
        SECOND_FACTORY_NAME,
        SECOND_FACTORY_USERS.admin.phone,
        SECOND_FACTORY_USERS.agent.phone,
      ],
    )) as { id: number; staff: number; employee: number }[];
    ({ id: factoryB, staff: staffOfB, employee: employeeOfB } = b);
  });

  afterAll(async () => {
    await run?.rollbackTransaction();
    await run?.release();
    await ds?.destroy();
  });

  const asB = <T>(fn: () => Promise<T>) =>
    factoryScopeStorage.run(
      {
        route: 'POST /test',
        kind: 'factory',
        area: 'fertilizer',
        actorFactoryId: factoryB,
        crossFactoryReads: new Map(),
        allowed: 0,
      } satisfies FactoryScopeContext,
      fn,
    );
  /** What the database holds, not what the object says. */
  const stored = async (table: string, id: number | string) =>
    (
      (await run.query(`SELECT factory_id FROM ${table} WHERE id = $1`, [
        id,
      ])) as { factory_id: number | null }[]
    )[0].factory_id;

  it("a batch gets the caller's factory, and its movement the batch's", async () => {
    const batches = run.manager.getRepository(FertilizerBatchEntity);
    const batch = await asB(() =>
      batches.save(
        batches.create({
          item: 'Stamp test',
          category: 'Fertilizer',
          quantityKg: '10',
          unit: 'kg',
          receivedDate: '2026-01-01',
          expiryDate: '2027-01-01',
        }),
      ),
    );
    expect(await stored('fertilizer_batches', batch.id)).toBe(factoryB);

    // no caller here: a scheduled job, for example
    const movements = run.manager.getRepository(StockMovementEntity);
    const movement = await movements.save(
      movements.create({
        batchId: batch.id,
        type: 'Incoming',
        quantityKg: '10',
        movementDate: '2026-01-01',
        recordedBy: 'Stamp test',
      }),
    );
    expect(await stored('stock_movements', movement.id)).toBe(factoryB);
  });

  it("attendance gets the employee's factory", async () => {
    const attendance = run.manager.getRepository(EmployeeAttendanceEntity);
    const row = await attendance.save(
      attendance.create({
        employeeId: employeeOfB,
        date: '2020-01-01',
        status: 'Present',
      }),
    );
    expect(await stored('employee_attendance', row.id)).toBe(factoryB);
  });

  it("an audit entry written with insert() gets the acting user's factory", async () => {
    const id = 'AUD-STAMP-TEST';
    await run.manager.getRepository(AuditLogEntity).insert({
      id,
      userId: staffOfB,
      userName: 'Stamp test',
      role: 'Administrator',
      action: 'Stamp test',
      module: 'Administration',
    });
    expect(await stored('audit_logs', id)).toBe(factoryB);
  });

  it('a public holiday stays shared; a closure belongs to its factory', async () => {
    const holidays = run.manager.getRepository(HolidayEntity);
    const add = (type: 'public' | 'closure', date: string) =>
      asB(() =>
        holidays.save(
          holidays.create({ type, date, name: 'Stamp test', source: 'manual' }),
        ),
      );
    expect(
      await stored('holidays', (await add('public', '2020-01-02')).id),
    ).toBeNull();
    expect(
      await stored('holidays', (await add('closure', '2020-01-03')).id),
    ).toBe(factoryB);
  });
});
