import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Every table that gets a factory here, with the columns of its factory index. */
const TABLES: Record<string, string> = {
  tea_collection_records: 'factory_id, collection_date',
  settlements: 'factory_id',
  estate_advances: 'factory_id',
  fertilizer_requests: 'factory_id',
  fertilizer_deliveries: 'factory_id',
  fertilizer_charges: 'factory_id',
  fertilizer_payments: 'factory_id',
  stock_movements: 'factory_id',
  fertilizer_batches: 'factory_id',
  employees: 'factory_id',
  salary_advances: 'factory_id',
  employee_attendance: 'factory_id, date',
  payroll_runs: 'factory_id',
  pay_rates: 'factory_id',
  pay_adjustments: 'factory_id',
  expense_entries: 'factory_id, entry_date',
  complaints: 'factory_id',
  grade_correction_requests: 'factory_id',
  agent_day_status: 'factory_id, day',
  holiday_requests: 'factory_id',
  holidays: 'factory_id, date',
  estate_documents: 'factory_id',
  audit_logs: 'factory_id, created_at',
};
/** Had the column (always empty) before this migration, so `down()` keeps it. */
const HAD_COLUMN = 'fertilizer_requests';
/** An entry with no factory is a platform or system action: it stays empty and stops nothing. */
const MAY_STAY_EMPTY = 'audit_logs';

/**
 * Each row's factories, from its links only (never a guess), into `m1_trace`:
 * no factory = can't be traced; one = traced; two or more = the links disagree.
 * - An estate counts only if one factory ever had it (approved, suspended or left links).
 * - Shared rows aren't listed, so they stay empty: Poya and public holidays, role pay rates.
 * `database/checks/factory-trace-pgadmin.sql` shows the same counts, read-only.
 */
const TRACE = [
  `CREATE TEMP TABLE m1_trace (
     table_name text NOT NULL, row_id text NOT NULL, fs int[] NOT NULL,
     PRIMARY KEY (table_name, row_id)) ON COMMIT DROP`,
  `CREATE TEMP TABLE m1_estate ON COMMIT DROP AS
     SELECT estate_id, min(factory_id) AS factory_id FROM estate_factory_memberships
      WHERE status IN ('approved', 'suspended', 'left')
      GROUP BY estate_id HAVING count(DISTINCT factory_id) = 1`,
  trace('tea_collection_records', [
    `(SELECT factory_id FROM routes WHERE id = t.route_id)`,
    `(SELECT factory_id FROM collection_agents WHERE id = t.agent_id)`,
    estate(),
  ]),
  trace('fertilizer_requests', [
    `t.factory_id`,
    `(SELECT factory_id FROM routes WHERE id = t.route_id)`,
    estate(),
  ]),
  trace('employees', [
    staff('t.user_id'),
    `(SELECT min(factory_id) FROM collection_agents WHERE hr_employee_id = t.id)`,
    `(SELECT max(factory_id) FROM collection_agents WHERE hr_employee_id = t.id)`,
  ]),
  trace('settlements', [
    `(SELECT factory_id FROM routes WHERE id = t.route_id)`,
    estate(),
  ]),
  trace('estate_advances', [estate()]),
  trace('estate_documents', [estate()]),
  trace('fertilizer_deliveries', [
    `(SELECT factory_id FROM routes WHERE id = t.route_id)`,
    `(SELECT factory_id FROM collection_agents WHERE id = t.pickup_agent_id)`,
    parent('fertilizer_requests', 't.request_id'),
    estate(),
  ]),
  trace('fertilizer_charges', [
    parent('fertilizer_requests', 't.fertilizer_request_id'),
    parent('fertilizer_deliveries', 't.delivery_id'),
    estate(),
  ]),
  trace('fertilizer_payments', [
    parent('fertilizer_requests', 't.request_id'),
    estate(),
  ]),
  trace('stock_movements', [
    parent('fertilizer_requests', 't.linked_request_id'),
    estate(),
  ]),
  // a batch: the factories of its stock movements
  `INSERT INTO m1_trace
     SELECT 'fertilizer_batches', b.id::text, ARRAY(
       SELECT DISTINCT f FROM stock_movements m
         JOIN m1_trace x ON x.table_name = 'stock_movements' AND x.row_id = m.id::text
         CROSS JOIN unnest(x.fs) f
        WHERE m.batch_id = b.id)
       FROM fertilizer_batches b`,
  ...['salary_advances', 'employee_attendance', 'payroll_runs'].map((t) =>
    trace(t, everyFactoryOf('employees', 't.employee_id')),
  ),
  trace(
    'pay_rates',
    everyFactoryOf('employees', 't.employee_id'),
    `t.scope = 'employee'`,
  ),
  trace('pay_adjustments', [staff('t.requested_by_user_id')]),
  trace('expense_entries', [staff('t.created_by_user_id')]),
  trace('complaints', [
    parent('tea_collection_records', 't.collection_record_id'),
    parent('fertilizer_requests', 't.fertilizer_request_id'),
  ]),
  trace(
    'grade_correction_requests',
    everyFactoryOf('tea_collection_records', 't.delivery_id'),
  ),
  trace('agent_day_status', [
    `(SELECT factory_id FROM collection_agents WHERE id = t.agent_id)`,
  ]),
  trace('holiday_requests', [staff('t.requested_by_user_id')]),
  trace(
    'holidays',
    [staff('t.created_by_user_id')],
    `t.type IN ('closure', 'weekly')`,
  ),
  trace('audit_logs', [
    staff('t.user_id'),
    `(SELECT a.factory_id FROM collection_agents a JOIN factory_employees fe ON fe.id = a.employee_id WHERE fe.user_id = t.user_id)`,
  ]),
];

/** The row's key as text; `agent_day_status` is keyed by agent and day. */
function rowId(table: string): string {
  return table === 'agent_day_status'
    ? `(t.agent_id || ':' || t.day)`
    : `t.id::text`;
}
/** The estate's factory, if only one factory ever had it. */
function estate(): string {
  return `(SELECT factory_id FROM m1_estate WHERE estate_id = t.estate_id)`;
}
/** The factory of a staff or agent login. */
function staff(userId: string): string {
  return `(SELECT factory_id FROM factory_employees WHERE user_id = ${userId})`;
}
/** A linked row's factory, when that row itself traced to exactly one. */
function parent(table: string, id: string): string {
  return `(SELECT fs[1] FROM m1_trace WHERE table_name = '${table}' AND row_id = (${id})::text AND cardinality(fs) = 1)`;
}
/** All of the parent's factories, so a parent whose links disagree makes its children disagree. */
function everyFactoryOf(table: string, id: string): string {
  return `SELECT unnest(fs) FROM m1_trace WHERE table_name = '${table}' AND row_id = (${id})::text`;
}
function trace(
  table: string,
  links: string[] | string,
  where = 'TRUE',
): string {
  const from = Array.isArray(links)
    ? `unnest(ARRAY[${links.join(', ')}]::int[]) x`
    : `(${links}) p(x)`;
  return `INSERT INTO m1_trace
    SELECT '${table}', ${rowId(table)}, ARRAY(SELECT DISTINCT x FROM ${from} WHERE x IS NOT NULL)
      FROM ${table} t WHERE ${where}`;
}

/** Every column that points at a factory: a foreign key to factories, or named factory_id. */
const FACTORY_COLUMNS = `
  SELECT DISTINCT cl.relname::text AS tbl, a.attname::text AS col
    FROM pg_constraint co
    JOIN pg_class cl ON cl.oid = co.conrelid
    JOIN pg_namespace ns ON ns.oid = cl.relnamespace AND ns.nspname = 'public'
    JOIN unnest(co.conkey) WITH ORDINALITY k(attnum, ord) ON true
    JOIN unnest(co.confkey) WITH ORDINALITY fk(attnum, ord) ON fk.ord = k.ord
    JOIN pg_attribute a ON a.attrelid = co.conrelid AND a.attnum = k.attnum
    JOIN pg_attribute fa ON fa.attrelid = co.confrelid AND fa.attnum = fk.attnum
   WHERE co.contype = 'f' AND co.confrelid = 'public.factories'::regclass AND fa.attname = 'id'
  UNION
  SELECT c.table_name::text, c.column_name::text
    FROM information_schema.columns c
    JOIN information_schema.tables tb
      ON tb.table_schema = c.table_schema AND tb.table_name = c.table_name
     AND tb.table_type = 'BASE TABLE'
   WHERE c.table_schema = 'public' AND c.column_name = 'factory_id'`;

interface TraceCount {
  table_name: string;
  untraced: number;
  disagree: number;
}

/**
 * Multi-factory separation, step 1 (M1): every factory-side record gets its factory.
 *
 * - `factory_id` (nullable for now), its foreign key and an index on 22 tables;
 *   `fertilizer_requests` already had the column.
 * - Existing rows are filled from their own links. A row with no link goes to the only factory
 *   that has data; each table where that happened is logged and gets one audit entry (counts only).
 * - It stops before changing anything if any row's links disagree, or if rows can't be traced
 *   and the number of factories with data isn't exactly one. The message holds counts only.
 * - A new factory starts inactive.
 *
 * New rows are stamped by `common/factory-stamp.subscriber.ts`. Nothing reads the column yet.
 */
export class FactoryOnEveryRecord1798276200570 implements MigrationInterface {
  name = 'FactoryOnEveryRecord1798276200570';

  async up(queryRunner: QueryRunner): Promise<void> {
    const q = <T>(sql: string, params?: unknown[]) =>
      queryRunner.query(sql, params) as Promise<T[]>;
    const tables = Object.keys(TABLES);

    // No row may appear between the count and the fill. Fail instead of queueing behind a long
    // transaction, which would hold up the live site too.
    await q(`SET LOCAL lock_timeout = '20s'`);
    await q(`LOCK TABLE ${tables.join(', ')} IN SHARE ROW EXCLUSIVE MODE`);

    for (const sql of TRACE) await q(sql);
    const counts = await q<TraceCount>(
      `SELECT table_name,
              count(*) FILTER (WHERE cardinality(fs) = 0)::int AS untraced,
              count(*) FILTER (WHERE cardinality(fs) > 1)::int AS disagree
         FROM m1_trace GROUP BY table_name ORDER BY table_name`,
    );
    const withData = await this.factoriesWithData(q);
    const only = this.checkOrStop(counts, withData);

    for (const t of tables) {
      if (t !== HAD_COLUMN) await q(`ALTER TABLE ${t} ADD factory_id integer`);
      await q(
        `UPDATE ${t} t SET factory_id = x.fs[1] FROM m1_trace x
          WHERE x.table_name = $1 AND x.row_id = ${rowId(t)}
            AND cardinality(x.fs) = 1 AND t.factory_id IS NULL`,
        [t],
      );
    }
    const assigned = counts.filter(
      (c) => c.untraced > 0 && c.table_name !== MAY_STAY_EMPTY,
    );
    for (const { table_name: t, untraced } of assigned) {
      await q(
        `UPDATE ${t} t SET factory_id = $2 FROM m1_trace x
          WHERE x.table_name = $1 AND x.row_id = ${rowId(t)} AND cardinality(x.fs) = 0`,
        [t, only],
      );
      console.log(
        `M1: ${t} ${untraced} untraced rows assigned to factory ${only}`,
      );
      await this.audit(q, t, untraced, only!);
    }

    for (const [t, columns] of Object.entries(TABLES)) {
      if (t !== HAD_COLUMN) {
        await q(
          `ALTER TABLE ${t} ADD CONSTRAINT ${t}_factory_id_fkey
             FOREIGN KEY (factory_id) REFERENCES factories(id) ON DELETE RESTRICT`,
        );
      }
      await q(`CREATE INDEX idx_${t}_factory ON ${t} (${columns})`);
    }
    await q(`ALTER TABLE factories ALTER COLUMN status SET DEFAULT 'inactive'`);
    await q(`DROP TABLE m1_trace, m1_estate`);
    await q(`SET LOCAL lock_timeout = DEFAULT`);
  }

  /** Drops the columns, their keys and indexes. The audit entries stay: they happened. */
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE factories ALTER COLUMN status SET DEFAULT 'active'`,
    );
    for (const t of Object.keys(TABLES)) {
      await queryRunner.query(`DROP INDEX idx_${t}_factory`);
      if (t !== HAD_COLUMN) {
        await queryRunner.query(`ALTER TABLE ${t} DROP COLUMN factory_id`);
      }
    }
  }

  /** Factories that any row in any table points at. One that merely exists doesn't count. */
  private async factoriesWithData(
    q: <T>(sql: string) => Promise<T[]>,
  ): Promise<number[]> {
    const columns = await q<{ tbl: string; col: string }>(FACTORY_COLUMNS);
    const rows = await q<{ f: number }>(
      `${columns
        .map(
          (c) =>
            `SELECT "${c.col}" AS f FROM public."${c.tbl}" WHERE "${c.col}" IS NOT NULL`,
        )
        .join(' UNION ')} ORDER BY f`,
    );
    return rows.map((r) => r.f);
  }

  /** The factory that untraced rows go to (undefined when there are none), or throws. */
  private checkOrStop(
    counts: TraceCount[],
    withData: number[],
  ): number | undefined {
    const untraced = counts.filter(
      (c) => c.untraced > 0 && c.table_name !== MAY_STAY_EMPTY,
    );
    const rows = untraced.reduce((n, c) => n + c.untraced, 0);
    const disagree = counts.reduce((n, c) => n + c.disagree, 0);
    if (disagree === 0 && (rows === 0 || withData.length === 1)) {
      return withData[0];
    }
    const list = (key: 'untraced' | 'disagree') =>
      counts
        .filter(
          (c) =>
            c[key] > 0 &&
            !(key === 'untraced' && c.table_name === MAY_STAY_EMPTY),
        )
        .map((c) => `${c.table_name} ${c[key]}`)
        .join(', ');
    throw new Error(
      `M1 stopped: ${withData.length} factories have data; ` +
        `${rows} rows can't be traced${rows ? ` (${list('untraced')})` : ''}; ` +
        `${disagree} rows have links that disagree${disagree ? ` (${list('disagree')})` : ''}. ` +
        `Nothing was changed.`,
    );
  }

  /** One entry per table. audit_logs is locked, so the next free number can't be taken. */
  private async audit(
    q: <T>(sql: string, params?: unknown[]) => Promise<T[]>,
    table: string,
    rows: number,
    factoryId: number,
  ): Promise<void> {
    await q(
      `INSERT INTO audit_logs
         (id, user_id, user_name, role, action, module, record, details, after, factory_id)
       SELECT 'AUD-' || to_char(coalesce(max(substring(id FROM '^AUD-([0-9]+)$')::int), 0) + 1, 'FM999900000'),
              NULL, 'Database migration', 'Platform', 'Factory assigned by migration',
              'Administration', $1, $2, $3::jsonb, $4
         FROM audit_logs`,
      [
        table,
        `${rows} rows with no link to a factory were assigned to the only factory with data`,
        JSON.stringify({ table, rows }),
        factoryId,
      ],
    );
  }
}
