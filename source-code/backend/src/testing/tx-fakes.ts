import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Test helpers for money decisions that lock rows and write everything in one transaction.
 *
 * `attachSerialTx(entries)` gives a spec's fake repositories one `manager` whose
 * `transaction(fn)`:
 * - runs ONE transaction at a time, like two requests waiting on the same row lock: a second
 *   decision starts only after the first has committed or rolled back. So "two people decide at
 *   the same moment" is `Promise.allSettled([decideA(), decideB()])`, and code that checks a
 *   status before its transaction (unlocked) lets both through, while code that re-reads inside
 *   it sees the first one's result;
 * - ROLLS BACK when `fn` throws: every registered repository that keeps its rows in a `rows`
 *   array or Map (or a `store` Map) gets its rows (and their fields) back as they were. That is what
 *   lets a spec prove that a decision whose audit write failed left nothing behind;
 * - treats a transaction opened inside another (the audit write's savepoint) as nested: it
 *   doesn't wait for the lock it already holds, and rolls back only its own changes.
 *
 * Lock options (`lock: { mode: 'pessimistic_write' }`) are ignored by the fakes; the one-at-a-
 * time rule above is what stands in for them.
 */

type Row = Record<string, unknown>;
type Restore = () => void;

function snapshot(repo: object): Restore | null {
  const r = repo as { rows?: unknown; store?: unknown };
  if (Array.isArray(r.rows)) {
    const live = r.rows as Row[];
    const rows = [...live];
    const fields = rows.map((x) => ({ ...x }));
    return () => {
      live.splice(0, live.length, ...rows);
      rows.forEach((row, i) => {
        for (const k of Object.keys(row)) delete row[k];
        Object.assign(row, fields[i]);
      });
    };
  }
  const map =
    r.store instanceof Map ? r.store : r.rows instanceof Map ? r.rows : null;
  if (map) {
    const live = map as Map<unknown, Row>;
    const entries = [...live.entries()];
    const fields = entries.map(([, v]) => ({ ...v }));
    return () => {
      live.clear();
      entries.forEach(([k, v], i) => {
        for (const key of Object.keys(v)) delete v[key];
        Object.assign(v, fields[i]);
        live.set(k, v);
      });
    };
  }
  return null;
}

export class SerialTxManager {
  private readonly repos = new Map<unknown, object>();
  private tail: Promise<void> = Promise.resolve();
  private readonly inside = new AsyncLocalStorage<true>();
  /** How many top-level transactions committed / rolled back (for assertions). */
  committed = 0;
  rolledBack = 0;
  /** Raw statements run through the manager (only the advisory locks use it); answered with []. */
  readonly queries: Array<{ sql: string; params: unknown[] }> = [];

  query(sql: string, params: unknown[] = []): Promise<unknown[]> {
    this.queries.push({ sql, params });
    return Promise.resolve([]);
  }

  register(entity: unknown, repo: object): void {
    this.repos.set(entity, repo);
    (repo as { manager?: SerialTxManager }).manager = this;
  }

  getRepository(entity: unknown): never {
    const repo = this.repos.get(entity);
    if (!repo) {
      throw new Error(`No fake repository registered for ${String(entity)}`);
    }
    return repo as never;
  }

  async transaction<T>(fn: (m: SerialTxManager) => Promise<T>): Promise<T> {
    if (this.inside.getStore()) return this.run(fn, false);
    const before = this.tail;
    let release!: () => void;
    this.tail = new Promise<void>((resolve) => (release = resolve));
    await before;
    try {
      return await this.inside.run(true, () => this.run(fn, true));
    } finally {
      release();
    }
  }

  private async run<T>(
    fn: (m: SerialTxManager) => Promise<T>,
    topLevel: boolean,
  ): Promise<T> {
    const restores = [...this.repos.values()]
      .map(snapshot)
      .filter((r): r is Restore => r !== null);
    try {
      const out = await fn(this);
      if (topLevel) this.committed++;
      return out;
    } catch (err) {
      restores.forEach((restore) => restore());
      if (topLevel) this.rolledBack++;
      throw err;
    }
  }
}

/** One serial manager over `entries` (entity class → fake repository), set as each fake's `manager`. */
export function attachSerialTx(
  entries: Array<[unknown, object]>,
): SerialTxManager {
  const m = new SerialTxManager();
  for (const [entity, repo] of entries) m.register(entity, repo);
  return m;
}

/** Settles all, then splits: what succeeded and what was refused. */
export async function atTheSameMoment<T>(
  ...calls: Array<() => Promise<T>>
): Promise<{ won: T[]; refused: unknown[] }> {
  const results = await Promise.allSettled(calls.map((c) => c()));
  return {
    won: results
      .filter(
        (r): r is PromiseFulfilledResult<Awaited<T>> =>
          r.status === 'fulfilled',
      )
      .map((r) => r.value as T),
    refused: results
      .filter((r): r is PromiseRejectedResult => r.status === 'rejected')
      .map((r) => r.reason as unknown),
  };
}
