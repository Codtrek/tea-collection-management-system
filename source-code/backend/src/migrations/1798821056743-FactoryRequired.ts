import type { MigrationInterface, QueryRunner } from 'typeorm';

type Q = <T = Record<string, unknown>>(
  sql: string,
  params?: unknown[],
) => Promise<T[]>;

/**
 * The factory-side tables whose `factory_id` becomes required. Not here: `audit_logs` (empty = a
 * platform or system action), `notifications` (the agent and owner apps' rows have none),
 * `estate_documents` (an estate being registered has no factory yet; files are F2b) and
 * `holidays` (Poya / public holidays are shared; they get `holidays_factory_check` instead).
 */
export const M3_REQUIRED_TABLES = [
  'agent_day_status',
  'complaints',
  'employee_attendance',
  'employees',
  'estate_advances',
  'expense_entries',
  'fertilizer_batches',
  'fertilizer_charges',
  'fertilizer_deliveries',
  'fertilizer_payments',
  'fertilizer_requests',
  'grade_correction_requests',
  'holiday_requests',
  'pay_adjustments',
  'pay_rates',
  'payroll_runs',
  'salary_advances',
  'settlements',
  'stock_movements',
  'tea_collection_records',
  'tea_collection_requests',
] as const;

/** The only `system_settings` key still read: the platform's session and password rules. */
export const M3_KEPT_SYSTEM_KEYS = ['security'];

const HOLIDAY_CHECK = `(factory_id IS NOT NULL OR type IN ('public', 'poya') OR source = 'google')`;

const LIVE = `((status)::text <> 'legacy'::text)`;

/**
 * Multi-factory separation, F8b-1 (M3): nothing factory-side is saved without a factory.
 *
 * - **Checks first.** If any row of the tables above has no factory, or a closure holiday has
 *   none, it stops with counts only (no ids, names or values) and changes nothing. It never
 *   guesses a factory: such rows are fixed by a reviewed PR first.
 * - `factory_id` NOT NULL on those tables; `holidays_factory_check` on holidays.
 * - The live settlement key becomes one per estate, factory and month (an estate that supplies
 *   two factories is settled by each).
 * - `system_settings` keeps only `security`. The factory-level keys (each factory has its own
 *   copy in `factory_settings` since M2, and they are no longer read here) and the four retired
 *   keys are deleted; every deleted row is kept as it was in `m3_retired_settings` for `down()`.
 * - The NIC keys stay system-wide: sign-in, password reset, the platform script and the HR and
 *   login checks still find a person by NIC without a factory.
 * - `m2_setting_copies` and `m2_removed_defaults` are kept.
 *
 * Only `SET NOT NULL` / `DROP NOT NULL`: the foreign keys and indexes on `factory_id` stay as
 * they are (the generated version dropped and re-created them, and re-created several indexes
 * with their columns in another order on `down()`).
 *
 * `database/checks/f8b-m3-pgadmin-before.sql` / `-after.sql` show the same checks.
 */
export class FactoryRequired1798821056743 implements MigrationInterface {
  name = 'FactoryRequired1798821056743';

  async up(queryRunner: QueryRunner): Promise<void> {
    const q: Q = (sql, params) => queryRunner.query(sql, params);
    await q(`SET LOCAL lock_timeout = '20s'`);
    // nothing may be written to these between the checks and the change
    await q(
      `LOCK TABLE ${[...M3_REQUIRED_TABLES, 'holidays', 'system_settings'].join(', ')}
         IN SHARE ROW EXCLUSIVE MODE`,
    );

    const problems = await this.upProblems(q);
    if (problems.length > 0) {
      throw new Error(
        `M3 stopped: ${problems.join(', ')}. Nothing was changed. Give these rows their factory in a reviewed PR first; M3 never guesses one.`,
      );
    }

    for (const t of M3_REQUIRED_TABLES) {
      await q(`ALTER TABLE "${t}" ALTER COLUMN "factory_id" SET NOT NULL`);
    }
    await q(
      `ALTER TABLE "holidays" ADD CONSTRAINT "holidays_factory_check" CHECK ${HOLIDAY_CHECK}`,
    );
    await q(`DROP INDEX "public"."settlements_estate_period_live_key"`);
    await q(
      `CREATE UNIQUE INDEX "settlements_estate_period_live_key" ON "settlements" ("estate_id", "factory_id", "period") WHERE ${LIVE}`,
    );

    await q(`CREATE TABLE m3_retired_settings (
               key varchar(60) PRIMARY KEY,
               value jsonb NOT NULL,
               updated_by varchar(100),
               updated_at timestamp)`);
    const copied = await q<{ key: string }>(
      `INSERT INTO m3_retired_settings (key, value, updated_by, updated_at)
       SELECT key, value, updated_by, updated_at FROM system_settings
        WHERE key <> ALL($1::text[])
       RETURNING key`,
      [M3_KEPT_SYSTEM_KEYS],
    );
    await q(`DELETE FROM system_settings WHERE key <> ALL($1::text[])`, [
      M3_KEPT_SYSTEM_KEYS,
    ]);
    console.log(
      `M3: factory_id required on ${M3_REQUIRED_TABLES.length} tables; ${copied.length} unused system_settings rows moved to m3_retired_settings.`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const q: Q = (sql, params) => queryRunner.query(sql, params);
    await q(`SET LOCAL lock_timeout = '20s'`);
    await q(
      `LOCK TABLE settlements, holidays, system_settings IN SHARE ROW EXCLUSIVE MODE`,
    );

    const [c] = await q<{ twice: number; taken: number }>(
      `SELECT
         (SELECT count(*)::int FROM (SELECT 1 FROM settlements WHERE ${LIVE}
                                      GROUP BY estate_id, period HAVING count(*) > 1) d) AS twice,
         (SELECT count(*)::int FROM system_settings s
           WHERE s.key IN (SELECT key FROM m3_retired_settings)) AS taken`,
    );
    if (c.twice > 0 || c.taken > 0) {
      throw new Error(
        `M3 down stopped: ${c.twice} estates have live settlements at two factories for the same month, and ${c.taken} deleted settings keys are in system_settings again, so the old shape can't be restored. Nothing was changed.`,
      );
    }

    await q(
      `INSERT INTO system_settings (key, value, updated_by, updated_at)
       SELECT key, value, updated_by, updated_at FROM m3_retired_settings`,
    );
    await q(`DROP TABLE m3_retired_settings`);
    await q(`DROP INDEX "public"."settlements_estate_period_live_key"`);
    await q(
      `CREATE UNIQUE INDEX "settlements_estate_period_live_key" ON "settlements" ("estate_id", "period") WHERE ${LIVE}`,
    );
    await q(`ALTER TABLE "holidays" DROP CONSTRAINT "holidays_factory_check"`);
    for (const t of [...M3_REQUIRED_TABLES].reverse()) {
      await q(`ALTER TABLE "${t}" ALTER COLUMN "factory_id" DROP NOT NULL`);
    }
  }

  /** Counts only, one entry per table that has rows without a factory. */
  private async upProblems(q: Q): Promise<string[]> {
    const [counts] = await q<Record<string, number>>(
      `SELECT ${[
        ...M3_REQUIRED_TABLES.map(
          (t) =>
            `(SELECT count(*)::int FROM "${t}" WHERE factory_id IS NULL) AS "${t}"`,
        ),
        `(SELECT count(*)::int FROM holidays WHERE NOT ${HOLIDAY_CHECK}) AS "holidays"`,
      ].join(',\n              ')}`,
    );
    return Object.entries(counts)
      .filter(([, n]) => n > 0)
      .map(([t, n]) =>
        t === 'holidays'
          ? `holidays has ${n} closure rows with no factory`
          : `${t} has ${n} rows with no factory`,
      );
  }
}
