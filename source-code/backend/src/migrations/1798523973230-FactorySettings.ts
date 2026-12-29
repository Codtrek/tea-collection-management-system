import type { MigrationInterface, QueryRunner } from 'typeorm';

type Q = <T = Record<string, unknown>>(
  sql: string,
  params?: unknown[],
) => Promise<T[]>;

/**
 * One setting table: the columns copied for another factory (never `factory_id`), the key the
 * rows are sorted by, and the columns of the fingerprint. The fingerprint is the same text as in
 * `database/checks/factory-settings-pgadmin-*.sql`, so the two can be compared.
 */
interface SettingTable {
  table: string;
  /** a generated integer id (copies get new ids), a `GR-` id, or no id (a composite key) */
  id: 'serial' | 'grade' | 'none';
  /** the sort key of the fingerprint */
  order: string;
  /** every column except the id and `factory_id` */
  columns: string[];
  /** only these rows are a factory's setting (role pay rates; employee rates already have one) */
  where?: string;
}

const SETTING_TABLES: SettingTable[] = [
  {
    table: 'grade_rates',
    id: 'grade',
    order: 'id',
    columns: [
      'super_rate',
      'normal_rate',
      'effective_date',
      'set_by',
      'created_at',
      'reason',
      'cancelled_at',
      'cancelled_by',
      'cancel_reason',
    ],
  },
  {
    table: 'transport_rates',
    id: 'serial',
    order: 'id',
    columns: [
      'effective_date',
      'basis',
      'rate',
      'minimum_charge',
      'basis_confirmed',
      'never_applied',
      'reason',
      'set_by',
      'created_at',
      'cancelled_at',
      'cancelled_by',
      'cancel_reason',
    ],
  },
  {
    table: 'fertilizer_item_prices',
    id: 'serial',
    order: 'id',
    columns: [
      'item',
      'rate_per_kg',
      'effective_date',
      'set_by',
      'created_at',
      'unit',
      'bag_size_kg',
      'price_per_unit',
      'reason',
      'cancelled_at',
      'cancelled_by',
      'cancel_reason',
    ],
  },
  {
    table: 'pay_rates',
    id: 'serial',
    order: 'id',
    where: `scope = 'role'`,
    columns: [
      'scope',
      'role',
      'employee_id',
      'effective_date',
      'day_rate',
      'day_ot_rate',
      'night_rate',
      'night_ot_rate',
      'reason',
      'set_by',
      'source',
      'adjustment_id',
      'created_at',
    ],
  },
  {
    table: 'expense_categories',
    id: 'serial',
    order: 'id',
    columns: [
      'name',
      'active',
      'sort_order',
      'updated_by',
      'updated_at',
      'created_at',
    ],
  },
  {
    table: 'weekly_holiday_rules',
    id: 'serial',
    order: 'id',
    columns: [
      'category',
      'weekdays',
      'half_day_weekday',
      'effective_from',
      'created_by',
      'created_at',
    ],
  },
  {
    table: 'holiday_types',
    id: 'none',
    order: 'type',
    columns: [
      'type',
      'label',
      'paid',
      'work_allowed',
      'updated_by',
      'updated_at',
    ],
  },
  {
    table: 'role_permissions',
    id: 'none',
    order: 'role, module',
    columns: ['role', 'module', 'level'],
  },
];

/** The tables that get a new `factory_id` here (`pay_rates` already has one, from M1). */
const NEW_COLUMN = SETTING_TABLES.map((t) => t.table).filter(
  (t) => t !== 'pay_rates',
);

/** `system_settings` keys that stay platform-wide, and retired ones: never copied. */
const PLATFORM_SETTING_KEYS = [
  'security',
  'passwordPolicy',
  'sessionTimeout',
  'notifications',
  'defaultChannel',
];

/** Records that point at a setting row by id; another factory's are moved to its copy. */
const REFERENCES = [
  {
    table: 'settlements',
    column: 'transport_version_id',
    target: 'transport_rates',
  },
  {
    table: 'fertilizer_requests',
    column: 'price_id',
    target: 'fertilizer_item_prices',
  },
  {
    table: 'expense_entries',
    column: 'category_id',
    target: 'expense_categories',
  },
];

/** md5 of a table's rows, sorted, without `factory_id`: equal before and after = unchanged. */
function fingerprintSql(t: SettingTable, where: string): string {
  const cols = (t.id === 'none' ? [] : ['id']).concat(t.columns).join(', ');
  return `SELECT md5(coalesce(string_agg(ROW(${cols})::text, '|' ORDER BY ${t.order}), '')) AS v
            FROM ${t.table} WHERE ${where}`;
}

/** Each record that points at a setting row, with what that row says (amount, name, date). */
const REFERENCE_FINGERPRINTS: Record<string, string> = {
  settlements: `SELECT md5(coalesce(string_agg(ROW(s.id, s.transport_version_id, r.effective_date, r.basis, r.rate, r.minimum_charge)::text, '|' ORDER BY s.id), '')) AS v
                  FROM settlements s LEFT JOIN transport_rates r ON r.id = s.transport_version_id
                 WHERE s.transport_version_id IS NOT NULL AND (s.factory_id IS NULL OR s.factory_id = $1)`,
  fertilizer_requests: `SELECT md5(coalesce(string_agg(ROW(f.id, f.price_id, p.item, p.effective_date, p.rate_per_kg, p.price_per_unit)::text, '|' ORDER BY f.id), '')) AS v
                  FROM fertilizer_requests f LEFT JOIN fertilizer_item_prices p ON p.id = f.price_id
                 WHERE f.price_id IS NOT NULL AND (f.factory_id IS NULL OR f.factory_id = $1)`,
  expense_entries: `SELECT md5(coalesce(string_agg(ROW(e.id, e.category_id, c.name)::text, '|' ORDER BY e.id), '')) AS v
                  FROM expense_entries e LEFT JOIN expense_categories c ON c.id = e.category_id
                 WHERE e.category_id IS NOT NULL AND (e.factory_id IS NULL OR e.factory_id = $1)`,
  // every stored amount of settlements and payroll: nothing here may move
  settlement_amounts: `SELECT md5(coalesce(string_agg(ROW(id, super_kg, normal_kg, super_rate, normal_rate, gross_amount, adjustment_amount,
                    transport_cost, transport_charge, transport_carried_in, transport_carried_out, fertilizer_deduction, advance_deduction)::text,
                    '|' ORDER BY id), '')) AS v FROM settlements`,
  payroll_amounts: `SELECT md5(coalesce(string_agg(ROW(id, day_hours, day_ot_hours, night_hours, night_ot_hours, day_rate, day_ot_rate,
                    night_rate, night_ot_rate, gross, deductions_advances, deductions_other)::text, '|' ORDER BY id), '')) AS v
                  FROM payroll_runs`,
  system_settings: `SELECT md5(coalesce(string_agg(ROW(key, value, updated_by, updated_at)::text, '|' ORDER BY key), '')) AS v
                  FROM system_settings`,
};

/** Every column that points at a factory (as in M1): a foreign key to factories, or factory_id. */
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

/**
 * Multi-factory separation, step 2 (M2): each factory gets its own rates, settings and
 * permissions.
 *
 * - **Home factory** = the lowest factory id that has data (else the lowest factory id). It keeps
 *   every original row with its id; only `factory_id` is filled in. Nothing of it moves.
 * - **Every other registered factory** (inactive ones too) gets a copy of the full history:
 *   grade, transport and item prices, role pay rates, expense categories, weekly rules, holiday
 *   types and the permission matrix. `GR-` ids continue one numbering. Each copy is listed in
 *   `m2_setting_copies`, which `down()` uses.
 * - Records of another factory that point at a setting row (a settlement's transport rate, a
 *   fertilizer request's price, an expense's category) move to that factory's copy.
 * - `factory_settings` gets each factory's own copy of the factory-level `system_settings` keys
 *   (another factory's profile is built from its own `factories` row). `system_settings` itself
 *   is not changed; its factory-level keys are deleted in M3.
 * - **No factory at all** (a new, empty database): the default rows earlier migrations shipped
 *   belong to nobody, so they are removed (kept in `m2_removed_defaults` for `down()`); a
 *   factory gets its defaults when it is added.
 *
 * It stops before writing anything if a check fails, and the whole migration is undone if the
 * home factory's rows, its records' links or any stored settlement or payroll amount differ
 * after the copy. Messages hold counts only.
 * `database/checks/factory-settings-pgadmin-before.sql` / `-after.sql` show the same checks.
 */
export class FactorySettings1798523973230 implements MigrationInterface {
  name = 'FactorySettings1798523973230';

  async up(queryRunner: QueryRunner): Promise<void> {
    const q: Q = (sql, params) => queryRunner.query(sql, params);
    const tables = SETTING_TABLES.map((t) => t.table);

    // Nothing may be written to these between the checks and the copy.
    await q(`SET LOCAL lock_timeout = '20s'`);
    await q(
      `LOCK TABLE ${[...tables, 'system_settings', ...REFERENCES.map((r) => r.table)].join(', ')}
         IN SHARE ROW EXCLUSIVE MODE`,
    );

    const factories = (
      await q<{ id: number }>('SELECT id FROM factories ORDER BY id')
    ).map((f) => f.id);
    const withData = await this.factoriesWithData(q);
    await this.preChecks(q, factories);

    if (factories.length === 0) {
      await this.removeUnownedDefaults(q);
      for (const t of NEW_COLUMN) {
        await q(`ALTER TABLE ${t} ADD factory_id integer`);
      }
      await this.keys(q);
      return;
    }

    const home = withData[0] ?? factories[0];
    console.log(
      `M2: home factory #${home}` +
        (withData.length > 1
          ? ` (lowest id of ${withData.length} factories with data: ${withData.map((f) => `#${f}`).join(', ')})`
          : withData.length === 1
            ? ' (the only factory with data)'
            : ` (no factory has data; lowest id of ${factories.length} factories)`),
    );

    const before = await this.snapshot(q, home, false);

    await q(`CREATE TABLE m2_setting_copies (
               table_name varchar(40) NOT NULL,
               original_id varchar(20),
               factory_id integer NOT NULL,
               copy_id varchar(20))`);
    // the home factory, for down(): the one row with no table
    await q(
      `INSERT INTO m2_setting_copies (table_name, factory_id) VALUES ('', $1)`,
      [home],
    );
    for (const t of NEW_COLUMN) {
      await q(`ALTER TABLE ${t} ADD factory_id integer`);
    }
    for (const t of SETTING_TABLES) {
      await q(
        `UPDATE ${t.table} SET factory_id = $1 WHERE ${t.where ?? 'true'}`,
        [home],
      );
    }
    // the per-factory keys before the copies: the old ones allow one list only
    await this.keys(q);

    const others = factories.filter((f) => f !== home);
    for (const f of others) {
      for (const t of SETTING_TABLES) await this.copy(q, t, home, f);
    }
    for (const r of REFERENCES) {
      await q(
        `UPDATE ${r.table} x SET ${r.column} = m.copy_id::int
           FROM m2_setting_copies m
          WHERE m.table_name = $1 AND m.original_id = x.${r.column}::text
            AND m.factory_id = x.factory_id AND x.factory_id <> $2`,
        [r.target, home],
      );
    }

    await this.copySettings(q, factories, home);

    const after = await this.snapshot(q, home, true);
    const differ = Object.keys(before).filter((k) => before[k] !== after[k]);
    if (differ.length) {
      const refs = differ.filter((k) => k in REFERENCE_FINGERPRINTS).length;
      throw new Error(
        `M2 stopped: ${differ.length - refs} setting tables and ${refs} record links or amounts ` +
          `of factory #${home} differ after the copy. Nothing was changed.`,
      );
    }
    await q(`SET LOCAL lock_timeout = DEFAULT`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const q: Q = (sql, params) => queryRunner.query(sql, params);
    // no list of copies = M2 ran with no factory, so there is nothing to move back
    const [{ listed }] = await q<{ listed: boolean }>(
      `SELECT to_regclass('public.m2_setting_copies') IS NOT NULL AS listed`,
    );
    const [meta] = listed
      ? await q<{ factory_id: number }>(
          `SELECT factory_id FROM m2_setting_copies WHERE table_name = '' LIMIT 1`,
        )
      : [];

    // no copy list: factories set these up after M2 ran with none, so check before any change
    if (!meta) await this.downCollisions(q);

    if (meta) {
      const home = meta.factory_id;
      // rows another factory made after M2 that a record still uses can't go back to one list
      let used = 0;
      for (const r of REFERENCES) {
        const [{ n }] = await q<{ n: number }>(
          `SELECT count(*)::int AS n FROM ${r.table} x JOIN ${r.target} t ON t.id = x.${r.column}
            WHERE t.factory_id <> $1
              AND NOT EXISTS (SELECT 1 FROM m2_setting_copies m
                               WHERE m.table_name = $2 AND m.copy_id = t.id::text)`,
          [home, r.target],
        );
        used += n;
      }
      if (used > 0) {
        throw new Error(
          `M2 down stopped: ${used} records use prices, rates or categories that another factory ` +
            `created after M2. Nothing was changed.`,
        );
      }
      for (const r of REFERENCES) {
        await q(
          `UPDATE ${r.table} x SET ${r.column} = m.original_id::int
             FROM m2_setting_copies m
            WHERE m.table_name = $1 AND m.copy_id = x.${r.column}::text`,
          [r.target],
        );
      }
      for (const t of SETTING_TABLES) {
        await q(
          `DELETE FROM ${t.table} WHERE factory_id <> $1 AND ${t.where ?? 'true'}`,
          [home],
        );
      }
      await q(`UPDATE pay_rates SET factory_id = NULL WHERE scope = 'role'`);
      await q(`DROP TABLE m2_setting_copies`);
    }

    await q(
      `ALTER TABLE factory_settings DROP CONSTRAINT factory_settings_factory_id_fkey`,
    );
    await q(`DROP TABLE factory_settings`);
    for (const t of NEW_COLUMN) {
      await q(`ALTER TABLE ${t} DROP CONSTRAINT ${t}_factory_id_fkey`);
    }
    await q(`DROP INDEX expense_categories_factory_name_key`);
    await q(`DROP INDEX idx_weekly_holiday_rules_factory`);
    await q(`DROP INDEX fertilizer_item_prices_live_key`);
    await q(`DROP INDEX pay_rates_role_date_key`);
    await q(`DROP INDEX transport_rates_live_effective_key`);
    await q(`DROP INDEX grade_rates_live_effective_key`);
    await q(
      `ALTER TABLE expense_categories ADD CONSTRAINT expense_categories_name_key UNIQUE (name)`,
    );
    await q(`ALTER TABLE holiday_types DROP CONSTRAINT holiday_types_pkey`);
    await q(
      `ALTER TABLE holiday_types ADD CONSTRAINT holiday_types_pkey PRIMARY KEY (type)`,
    );
    await q(
      `ALTER TABLE role_permissions DROP CONSTRAINT role_permissions_pkey`,
    );
    await q(
      `ALTER TABLE role_permissions ADD CONSTRAINT role_permissions_pkey PRIMARY KEY (role, module)`,
    );
    for (const t of NEW_COLUMN) {
      await q(`ALTER TABLE ${t} DROP COLUMN factory_id`);
    }
    await q(
      `CREATE UNIQUE INDEX fertilizer_item_prices_live_key ON fertilizer_item_prices (item, effective_date) WHERE (cancelled_at IS NULL)`,
    );
    await q(
      `CREATE UNIQUE INDEX pay_rates_role_date_key ON pay_rates (role, effective_date) WHERE ((scope)::text = 'role'::text)`,
    );
    await q(
      `CREATE UNIQUE INDEX transport_rates_live_effective_key ON transport_rates (effective_date) WHERE (cancelled_at IS NULL)`,
    );
    await q(
      `CREATE UNIQUE INDEX grade_rates_live_effective_key ON grade_rates (effective_date) WHERE (cancelled_at IS NULL)`,
    );

    // M2 ran with no factory: the defaults it removed go back, with their ids, as they were
    const [{ kept }] = await q<{ kept: boolean }>(
      `SELECT to_regclass('public.m2_removed_defaults') IS NOT NULL AS kept`,
    );
    if (kept) {
      for (const t of SETTING_TABLES) {
        await q(
          `INSERT INTO ${t.table}
           SELECT (jsonb_populate_record(NULL::${t.table}, row_data)).*
             FROM m2_removed_defaults WHERE table_name = $1`,
          [t.table],
        );
      }
      await q(`DROP TABLE m2_removed_defaults`);
    }
  }

  /**
   * down() with no copy list: M2 ran when there was no factory, and any factory made since has its
   * own prices, rates and categories. The old one-list keys come back in down(), together with the
   * defaults M2 removed; if those would clash, stop now with a clear message instead of failing
   * half-way on a key. Nothing is changed either way.
   */
  private async downCollisions(q: Q): Promise<void> {
    const [{ kept }] = await q<{ kept: boolean }>(
      `SELECT to_regclass('public.m2_removed_defaults') IS NOT NULL AS kept`,
    );
    const keys: {
      table: string;
      label: string;
      cols: string;
      where: string;
    }[] = [
      {
        table: 'expense_categories',
        label: 'expense categories',
        cols: 'name',
        where: 'true',
      },
      {
        table: 'fertilizer_item_prices',
        label: 'item prices',
        cols: 'item, effective_date',
        where: 'cancelled_at IS NULL',
      },
      {
        table: 'pay_rates',
        label: 'role pay rates',
        cols: 'role, effective_date',
        where: "scope = 'role'",
      },
      {
        table: 'transport_rates',
        label: 'transport rates',
        cols: 'effective_date',
        where: 'cancelled_at IS NULL',
      },
      {
        table: 'grade_rates',
        label: 'grade rates',
        cols: 'effective_date',
        where: 'cancelled_at IS NULL',
      },
      {
        table: 'holiday_types',
        label: 'holiday types',
        cols: 'type',
        where: 'true',
      },
      {
        table: 'role_permissions',
        label: 'role permissions',
        cols: 'role, module',
        where: 'true',
      },
    ];
    const clashes: string[] = [];
    for (const k of keys) {
      // the rows there now, plus the defaults down() would put back
      const restored = kept
        ? ` UNION ALL SELECT ${k.cols} FROM (
              SELECT (jsonb_populate_record(NULL::${k.table}, row_data)).*
                FROM m2_removed_defaults WHERE table_name = '${k.table}') d WHERE ${k.where}`
        : '';
      const rows = await q<{ v: string }>(
        `SELECT concat_ws(' ', ${k.cols}) AS v
           FROM (SELECT ${k.cols} FROM ${k.table} WHERE ${k.where}${restored}) x
          GROUP BY ${k.cols} HAVING count(*) > 1 ORDER BY 1 LIMIT 3`,
      );
      if (rows.length > 0) {
        clashes.push(`${k.label} (${rows.map((r) => r.v).join(', ')})`);
      }
    }
    if (clashes.length > 0) {
      throw new Error(
        `M2 down stopped: ${clashes.join('; ')} exist once per factory (set up after M2 ran ` +
          `with no factory), so they can't go back to one shared list. Nothing was changed.`,
      );
    }
  }

  /** Factories that any row in any table points at (as in M1). One that merely exists doesn't count. */
  private async factoriesWithData(q: Q): Promise<number[]> {
    const columns = await q<{ tbl: string; col: string }>(FACTORY_COLUMNS);
    if (columns.length === 0) return [];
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

  /** Stops before any write: a link to a missing row, or rows in use with no factory to own them. */
  private async preChecks(q: Q, factories: number[]): Promise<void> {
    const [{ n: orphans }] = await q<{ n: number }>(
      `SELECT count(*)::int AS n FROM fertilizer_requests f
        WHERE f.price_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM fertilizer_item_prices p WHERE p.id = f.price_id)`,
    );
    let inUse = 0;
    if (factories.length === 0) {
      for (const r of REFERENCES) {
        const [{ n }] = await q<{ n: number }>(
          `SELECT count(*)::int AS n FROM ${r.table} WHERE ${r.column} IS NOT NULL`,
        );
        inUse += n;
      }
    }
    if (orphans > 0 || inUse > 0) {
      throw new Error(
        `M2 stopped: ${factories.length} factories; ${orphans} fertilizer requests point to a ` +
          `missing price; ${inUse} records use a setting row that no factory could own. ` +
          `Nothing was changed.`,
      );
    }
  }

  /**
   * No factory exists, so nothing owns the defaults earlier migrations inserted. They are kept,
   * as they were, in `m2_removed_defaults`, so `down()` can put them back.
   */
  private async removeUnownedDefaults(q: Q): Promise<void> {
    await q(`CREATE TABLE m2_removed_defaults (
               table_name varchar(40) NOT NULL,
               row_data jsonb NOT NULL)`);
    const removed: string[] = [];
    for (const t of SETTING_TABLES) {
      await q(
        `INSERT INTO m2_removed_defaults (table_name, row_data)
         SELECT $1, to_jsonb(x) FROM ${t.table} x WHERE ${t.where ?? 'true'}`,
        [t.table],
      );
      const [{ n }] = await q<{ n: number }>(
        `WITH d AS (DELETE FROM ${t.table} WHERE ${t.where ?? 'true'} RETURNING 1)
         SELECT count(*)::int AS n FROM d`,
      );
      if (n) removed.push(`${t.table} ${n}`);
    }
    console.log(
      `M2: no factory yet, so ${removed.length ? removed.join(', ') : 'no'} default rows ` +
        `were removed; each factory gets its defaults when it is added`,
    );
  }

  /** One fingerprint per table and per kind of link, for the home factory. */
  private async snapshot(
    q: Q,
    home: number,
    hasColumn: boolean,
  ): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const t of SETTING_TABLES) {
      // before M2 every row is the home factory's (role pay rates have no factory yet)
      const where = [t.where, hasColumn ? `factory_id = ${Number(home)}` : null]
        .filter(Boolean)
        .join(' AND ');
      const [{ v }] = await q<{ v: string }>(
        fingerprintSql(t, where || 'true'),
      );
      out[t.table] = v;
    }
    for (const [k, sql] of Object.entries(REFERENCE_FINGERPRINTS)) {
      const [{ v }] = await q<{ v: string }>(
        sql,
        sql.includes('$1') ? [home] : [],
      );
      out[k] = v;
    }
    if (hasColumn) {
      // the home factory's own settings must be exactly the old factory-level keys
      const [{ v }] = await q<{ v: number }>(
        `SELECT count(*)::int AS v FROM (
           (SELECT key, value FROM system_settings WHERE key <> ALL($2::text[])
            EXCEPT SELECT key, value FROM factory_settings WHERE factory_id = $1)
           UNION ALL
           (SELECT key, value FROM factory_settings WHERE factory_id = $1
            EXCEPT SELECT key, value FROM system_settings WHERE key <> ALL($2::text[]))) d`,
        [home, PLATFORM_SETTING_KEYS],
      );
      if (v !== 0) out.system_settings = `differs ${v}`;
    }
    return out;
  }

  /** Copies the home factory's rows of one table for factory `f`. */
  private async copy(
    q: Q,
    t: SettingTable,
    home: number,
    f: number,
  ): Promise<void> {
    const cols = t.columns.join(', ');
    const where = `factory_id = $1${t.where ? ` AND ${t.where}` : ''}`;
    if (t.id === 'none') {
      await q(
        `INSERT INTO ${t.table} (${cols}, factory_id)
         SELECT ${cols}, $2::int FROM ${t.table} WHERE ${where}`,
        [home, f],
      );
      return;
    }
    const rows = await q<{ id: string | number }>(
      `SELECT id FROM ${t.table} WHERE ${where} ORDER BY id`,
      [home],
    );
    for (const { id } of rows) {
      let copyId: string;
      if (t.id === 'grade') {
        // one GR- numbering for every factory: the highest number in use, plus one
        const [next] = await q<{ id: string }>(
          `SELECT 'GR-' || extract(year FROM g.effective_date)::int || '-' ||
                  lpad((coalesce((SELECT max(substring(id FROM '-([0-9]+)$')::int) FROM grade_rates), 0) + 1)::text, 4, '0') AS id
             FROM grade_rates g WHERE g.id = $1`,
          [id],
        );
        await q(
          `INSERT INTO grade_rates (id, ${cols}, factory_id)
           SELECT $2::varchar, ${cols}, $3::int FROM grade_rates WHERE id = $1`,
          [id, next.id, f],
        );
        copyId = next.id;
      } else {
        // a role pay rate made by a pay change belongs to that factory's pay change only
        const select = t.columns
          .map((c) => (c === 'adjustment_id' ? 'NULL' : c))
          .join(', ');
        const [ins] = await q<{ id: number }>(
          `INSERT INTO ${t.table} (${cols}, factory_id)
           SELECT ${select}, $2::int FROM ${t.table} WHERE id = $1 RETURNING id`,
          [id, f],
        );
        copyId = String(ins.id);
      }
      await q(
        `INSERT INTO m2_setting_copies (table_name, original_id, factory_id, copy_id)
         VALUES ($1, $2, $3, $4)`,
        [t.table, String(id), f, copyId],
      );
    }
  }

  /** Each factory's own copy of the factory-level keys; another factory's profile is its own. */
  private async copySettings(
    q: Q,
    factories: number[],
    home: number,
  ): Promise<void> {
    for (const f of factories) {
      await q(
        `INSERT INTO factory_settings (factory_id, key, value, updated_by, updated_at)
         SELECT $1::int, key, value, updated_by, updated_at FROM system_settings
          WHERE key <> ALL($2::text[]) AND ($1::int = $3::int OR key <> 'factoryProfile')`,
        [f, PLATFORM_SETTING_KEYS, home],
      );
      if (f !== home) {
        await q(
          `INSERT INTO factory_settings (factory_id, key, value, updated_by)
           SELECT id, 'factoryProfile',
                  jsonb_build_object('name', name, 'address', coalesce(location, ''),
                                     'contact', coalesce(contact_phone, ''),
                                     'email', coalesce(contact_email, '')),
                  'Database migration'
             FROM factories WHERE id = $1`,
          [f],
        );
      }
    }
  }

  /** `factory_settings`, NOT NULL and the per-factory keys, once every row has its factory. */
  private async keys(q: Q): Promise<void> {
    await q(
      `CREATE TABLE factory_settings (factory_id integer NOT NULL, key character varying(60) NOT NULL,
         value jsonb NOT NULL, updated_by character varying(100), updated_at TIMESTAMP DEFAULT now(),
         CONSTRAINT "PK_a10bd40d63811ce548d017a97d1" PRIMARY KEY (factory_id, key))`,
    );
    await q(
      `ALTER TABLE factory_settings ADD CONSTRAINT factory_settings_factory_id_fkey
         FOREIGN KEY (factory_id) REFERENCES factories(id) ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await q(`DROP INDEX grade_rates_live_effective_key`);
    await q(`DROP INDEX transport_rates_live_effective_key`);
    await q(`DROP INDEX pay_rates_role_date_key`);
    await q(`DROP INDEX fertilizer_item_prices_live_key`);
    await q(
      `ALTER TABLE expense_categories DROP CONSTRAINT expense_categories_name_key`,
    );
    await q(
      `ALTER TABLE role_permissions DROP CONSTRAINT role_permissions_pkey`,
    );
    await q(`ALTER TABLE holiday_types DROP CONSTRAINT holiday_types_pkey`);
    for (const t of NEW_COLUMN) {
      await q(`ALTER TABLE ${t} ALTER COLUMN factory_id SET NOT NULL`);
      await q(
        `ALTER TABLE ${t} ADD CONSTRAINT ${t}_factory_id_fkey FOREIGN KEY (factory_id)
           REFERENCES factories(id) ON DELETE RESTRICT ON UPDATE NO ACTION`,
      );
    }
    await q(
      `ALTER TABLE role_permissions ADD CONSTRAINT role_permissions_pkey PRIMARY KEY (module, role, factory_id)`,
    );
    await q(
      `ALTER TABLE holiday_types ADD CONSTRAINT holiday_types_pkey PRIMARY KEY (type, factory_id)`,
    );
    await q(
      `CREATE UNIQUE INDEX grade_rates_live_effective_key ON grade_rates (factory_id, effective_date) WHERE (cancelled_at IS NULL)`,
    );
    await q(
      `CREATE UNIQUE INDEX transport_rates_live_effective_key ON transport_rates (factory_id, effective_date) WHERE (cancelled_at IS NULL)`,
    );
    await q(
      `CREATE UNIQUE INDEX pay_rates_role_date_key ON pay_rates (factory_id, role, effective_date) WHERE ((scope)::text = 'role'::text)`,
    );
    await q(
      `CREATE UNIQUE INDEX fertilizer_item_prices_live_key ON fertilizer_item_prices (factory_id, item, effective_date) WHERE (cancelled_at IS NULL)`,
    );
    await q(
      `CREATE INDEX idx_weekly_holiday_rules_factory ON weekly_holiday_rules (factory_id)`,
    );
    await q(
      `CREATE UNIQUE INDEX expense_categories_factory_name_key ON expense_categories (factory_id, name)`,
    );
  }
}
