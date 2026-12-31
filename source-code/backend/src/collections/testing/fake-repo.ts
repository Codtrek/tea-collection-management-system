import { FindOperator } from 'typeorm';
import { NotificationEntity } from '../../dispatch/notification.entity';

/**
 * In-memory stand-in for the slice of TypeORM's Repository the grading code uses:
 * equality (and `In`) `where`, create/save (auto numeric ids), `update(criteria, patch)` returning
 * `affected` (the compare-and-swap the outbox claim relies on), and a `manager` whose
 * `transaction(fn)` hands the callback an EntityManager-like with `getRepository`.
 */
export class FakeRepo<T extends object> {
  readonly rows: T[] = [];
  private seq = 1;
  manager!: FakeManager;

  constructor(
    private readonly idKey: keyof T | null = 'id' as keyof T,
    /** fill `createdAt` on insert, as a `DEFAULT now()` column does */
    private readonly stampCreatedAt = false,
  ) {}

  seed(...items: T[]): this {
    for (const item of items) void this.save(item);
    return this;
  }

  private matches(row: T, where?: Partial<T>): boolean {
    if (!where) return true;
    return (Object.entries(where) as [keyof T, unknown][]).every(([k, v]) =>
      v instanceof FindOperator && v.type === 'in'
        ? (v.value as unknown[]).includes(row[k])
        : row[k] === v,
    );
  }

  find(opts?: { where?: Partial<T> }): Promise<T[]> {
    return Promise.resolve(
      this.rows.filter((r) => this.matches(r, opts?.where)),
    );
  }

  count(opts?: { where?: Partial<T> }): Promise<number> {
    return Promise.resolve(
      this.rows.filter((r) => this.matches(r, opts?.where)).length,
    );
  }

  findOne(opts: { where: Partial<T> }): Promise<T | null> {
    return Promise.resolve(
      this.rows.find((r) => this.matches(r, opts.where)) ?? null,
    );
  }

  create(partial: Partial<T>): T {
    return { ...partial } as T;
  }

  save<E extends T | T[]>(entity: E): Promise<E> {
    const items = (Array.isArray(entity) ? entity : [entity]) as T[];
    for (const item of items) {
      const rec = item as Record<keyof T, unknown>;
      if (this.idKey && rec[this.idKey] === undefined) {
        // never hand out an id a seeded row already uses
        const key = this.idKey;
        while (
          this.rows.some(
            (r) => (r as Record<keyof T, unknown>)[key] === this.seq,
          )
        )
          this.seq++;
        rec[key] = this.seq++;
      }
      if (this.stampCreatedAt && rec['createdAt' as keyof T] === undefined)
        rec['createdAt' as keyof T] = new Date();
      if (!this.rows.includes(item)) this.rows.push(item);
    }
    return Promise.resolve(entity);
  }

  remove<E extends T | T[]>(entity: E): Promise<E> {
    for (const item of (Array.isArray(entity) ? entity : [entity]) as T[]) {
      const i = this.rows.indexOf(item);
      if (i >= 0) this.rows.splice(i, 1);
    }
    return Promise.resolve(entity);
  }

  update(
    criteria: Partial<T>,
    patch: Partial<T>,
  ): Promise<{ affected: number }> {
    const hits = this.rows.filter((r) => this.matches(r, criteria));
    for (const r of hits) Object.assign(r, patch);
    return Promise.resolve({ affected: hits.length });
  }
}

export class FakeManager {
  private readonly repos = new Map<unknown, FakeRepo<object>>();

  register(entity: unknown, repo: FakeRepo<object>): void {
    this.repos.set(entity, repo);
    repo.manager = this;
  }

  getRepository(entity: unknown): FakeRepo<object> {
    const repo = this.repos.get(entity);
    if (!repo)
      throw new Error(`No fake repository registered for ${String(entity)}`);
    return repo;
  }

  transaction<T>(fn: (m: FakeManager) => Promise<T>): Promise<T> {
    return fn(this);
  }

  /**
   * Raw SQL. Row locks: nothing to lock in memory. The one write it plays is the inbox's
   * write-once insert (`writeOnce` in inbox/portal-inbox.ts): skipped when a row already has the
   * dedupe key, as `ON CONFLICT (dedupe_key) DO NOTHING` does.
   */
  async query(sql = '', params: unknown[] = []): Promise<unknown[]> {
    if (
      !/^\s*INSERT INTO notifications\b[\s\S]*ON CONFLICT \(dedupe_key\)/.test(
        sql,
      )
    )
      return [];
    const repo = this.repos.get(NotificationEntity) as
      | FakeRepo<NotificationEntity>
      | undefined;
    if (!repo) return [];
    const [userId, factoryId, type, title, body, refType, refKey, dedupeKey] =
      params as [
        number,
        number,
        string,
        string,
        string,
        string,
        string,
        string,
      ];
    if (repo.rows.some((r) => r.dedupeKey === dedupeKey)) return [];
    const saved = await repo.save({
      userId,
      factoryId,
      type,
      title,
      body,
      isRead: false,
      referenceType: refType,
      referenceKey: refKey,
      dedupeKey,
      createdAt: new Date(),
    } as unknown as NotificationEntity);
    return [{ id: (saved as { id: number }).id }];
  }
}
