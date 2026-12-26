import { FindOperator } from 'typeorm';

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

function matches(row: Row, where: Where = {}): boolean {
  return Object.entries(where).every(([k, v]) => {
    if (v instanceof FindOperator) {
      const val = v.value as unknown;
      if (v.type === 'in') return (val as unknown[]).includes(row[k]);
      if (v.type === 'between') {
        const [a, b] = val as [string, string];
        return (row[k] as string) >= a && (row[k] as string) <= b;
      }
      if (v.type === 'isNull') return row[k] === null || row[k] === undefined;
      throw new Error(`fake-db: no support for ${v.type}`);
    }
    return row[k] === v;
  });
}

function sortBy(rows: Row[], order?: Record<string, 'ASC' | 'DESC'>): Row[] {
  if (!order) return rows;
  const keys = Object.entries(order);
  return [...rows].sort((a, b) => {
    for (const [k, dir] of keys) {
      const x = a[k] as string | number;
      const y = b[k] as string | number;
      if (x === y) continue;
      return (x < y ? -1 : 1) * (dir === 'DESC' ? -1 : 1);
    }
    return 0;
  });
}

/**
 * In-memory stand-in for the slice of a TypeORM repository the plucking services use: `where`
 * with equality, `In`, `Between` and `IsNull`; `order`; create/save with serial ids. Rows are
 * handed out as copies, like a table, so a test sees only what was saved.
 */
export class FakeTable<T extends object> {
  readonly rows: T[] = [];
  private seq = 1;

  seed(...items: Partial<T>[]): this {
    for (const item of items) this.insert({ ...item } as T);
    return this;
  }

  private insert(item: T): T {
    const r = item as Row;
    if (r.id === undefined) {
      while (this.rows.some((x) => (x as Row).id === this.seq)) this.seq++;
      r.id = this.seq++;
    }
    const i = this.rows.findIndex((x) => (x as Row).id === r.id);
    if (i >= 0) this.rows[i] = { ...item };
    else this.rows.push({ ...item });
    return item;
  }

  find(
    opts: { where?: Where; order?: Record<string, 'ASC' | 'DESC'> } = {},
  ): Promise<T[]> {
    const hits = (this.rows as Row[]).filter((r) => matches(r, opts.where));
    return Promise.resolve(
      sortBy(hits, opts.order).map((r) => ({ ...r }) as T),
    );
  }

  findOne(opts: { where: Where }): Promise<T | null> {
    const hit = (this.rows as Row[]).find((r) => matches(r, opts.where));
    return Promise.resolve(hit ? ({ ...hit } as T) : null);
  }

  create(partial: Partial<T>): T {
    return { ...partial } as T;
  }

  save<E extends T>(entity: E): Promise<E> {
    return Promise.resolve(this.insert(entity) as E);
  }
}

/** A DataSource-like: repositories by entity class, `transaction`, `manager`, and the two raw queries. */
export class FakeDb {
  private readonly tables = new Map<unknown, FakeTable<object>>();
  /** user id → display name, for `PluckingAccessService.names`. */
  readonly names = new Map<number, string>();
  /** Every advisory day lock taken, as `estateId:key`. */
  readonly dayLocks: string[] = [];

  table<T extends object>(entity: new () => T): FakeTable<T> {
    if (!this.tables.has(entity))
      this.tables.set(entity, new FakeTable<object>());
    return this.tables.get(entity) as unknown as FakeTable<T>;
  }

  getRepository(entity: new () => object): FakeTable<object> {
    return this.table(entity);
  }

  get manager(): FakeDb {
    return this;
  }

  transaction<R>(fn: (m: FakeDb) => Promise<R>): Promise<R> {
    return fn(this);
  }

  query(sql: string, params: unknown[] = []): Promise<unknown[]> {
    if (sql.includes('pg_advisory_xact_lock')) {
      this.dayLocks.push(`${String(params[0])}:${String(params[1])}`);
      return Promise.resolve([]);
    }
    if (sql.includes('FROM users u')) {
      const ids = params[0] as number[];
      return Promise.resolve(
        ids
          .filter((id) => this.names.has(id))
          .map((id) => ({ id, name: this.names.get(id) })),
      );
    }
    throw new Error(`fake-db: unexpected query ${sql}`);
  }
}
