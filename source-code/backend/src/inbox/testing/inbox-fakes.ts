import { RolePermissionEntity } from '../../admin/role-permission.entity';
import { FakeRepo } from '../../collections/testing/fake-repo';
import { NotificationEntity } from '../../dispatch/notification.entity';
import { FactoryEmployee } from '../../users/factory-employee.entity';
import { User } from '../../users/user.entity';

/**
 * Test helpers for code that writes portal inbox items inside its own transaction
 * (inbox/portal-inbox.ts).
 *
 * `inboxWorld()` holds the four tables the inbox reads and writes. `attachTx()` gives a spec's
 * repositories a `manager` whose `transaction(fn)` hands `fn` an EntityManager-like and, like
 * Postgres, ROLLS BACK when `fn` throws: every repository that keeps a `rows` array gets its
 * rows (and their fields) back as they were. That is what lets a spec prove that a decision
 * that fails leaves no inbox item.
 */

type Row = Record<string, unknown>;
type WithRows = { rows: Row[] };
const hasRows = (r: object): r is WithRows =>
  Array.isArray((r as Partial<WithRows>).rows);

export interface InboxPerson {
  id: number;
  /** users.role: a portal role, or any other (collection_agent, estate_owner) to test exclusion */
  role: string;
  factoryId: number | null;
  status?: 'active' | 'inactive' | 'suspended';
}

export function inboxWorld(
  opts: {
    people?: InboxPerson[];
    /** permission cells; factory 1's unless `factoryId` says otherwise (M2: per factory) */
    grants?: Array<{
      role: string;
      module: string;
      level: string;
      factoryId?: number;
    }>;
  } = {},
) {
  const notifications = new FakeRepo<NotificationEntity>();
  const users = new FakeRepo<User>();
  const staff = new FakeRepo<FactoryEmployee>();
  const grants = new FakeRepo<RolePermissionEntity>(null);
  for (const p of opts.people ?? []) {
    void users.save({
      id: p.id,
      role: p.role,
      status: p.status ?? 'active',
    } as unknown as User);
    if (p.factoryId !== null) {
      void staff.save({
        user_id: p.id,
        factory_id: p.factoryId,
      } as unknown as FactoryEmployee);
    }
  }
  for (const g of opts.grants ?? []) {
    void grants.save({ ...g, factoryId: g.factoryId ?? 1 });
  }
  const entries: Array<[unknown, object]> = [
    [NotificationEntity, notifications],
    [User, users],
    [FactoryEmployee, staff],
    [RolePermissionEntity, grants],
  ];
  return { notifications, users, staff, grants, entries };
}

export class TxManager {
  private readonly repos = new Map<unknown, object>();

  register(entity: unknown, repo: object): void {
    this.repos.set(entity, repo);
    (repo as { manager?: TxManager }).manager = this;
  }

  getRepository(entity: unknown): never {
    const repo = this.repos.get(entity);
    if (!repo) {
      throw new Error(`No fake repository registered for ${String(entity)}`);
    }
    return repo as never;
  }

  async transaction<T>(fn: (m: TxManager) => Promise<T>): Promise<T> {
    const saved = [...this.repos.values()].filter(hasRows).map((repo) => ({
      repo,
      rows: [...repo.rows],
      fields: repo.rows.map((r) => ({ ...r })),
    }));
    try {
      return await fn(this);
    } catch (err) {
      for (const s of saved) {
        s.repo.rows.splice(0, s.repo.rows.length, ...s.rows);
        s.rows.forEach((row, i) => {
          for (const k of Object.keys(row)) delete row[k];
          Object.assign(row, s.fields[i]);
        });
      }
      throw err;
    }
  }
}

/** One manager over `entries` (entity class → fake repository), set as each fake's `manager`. */
export function attachTx(entries: Array<[unknown, object]>): TxManager {
  const m = new TxManager();
  for (const [entity, repo] of entries) m.register(entity, repo);
  return m;
}
