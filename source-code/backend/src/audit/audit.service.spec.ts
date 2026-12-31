import type { Repository } from 'typeorm';
import type { AuditLogEntity } from './audit-log.entity';
import { AuditService, type AuditActor } from './audit.service';

/** Minimal in-memory stand-in for the Repository surface AuditService uses. */
class FakeRepository<T extends { id: string }> {
  private readonly store = new Map<string, T>();

  find(opts?: { where?: { factoryId?: number } }): Promise<T[]> {
    const factoryId = opts?.where?.factoryId;
    return Promise.resolve(
      [...this.store.values()].filter(
        (r) =>
          factoryId === undefined ||
          (r as { factoryId?: number }).factoryId === factoryId,
      ),
    );
  }

  count(): Promise<number> {
    return Promise.resolve(this.store.size);
  }

  create(partial: Partial<T>): T {
    return partial as T;
  }

  /** Like the factory stamp subscriber: the acting user's factory (here 1, unless given). */
  save(record: T): Promise<T> {
    const withCreatedAt = {
      createdAt: new Date(),
      factoryId: 1,
      ...record,
    } as T;
    this.store.set(withCreatedAt.id, withCreatedAt);
    return Promise.resolve(withCreatedAt);
  }

  /** Like Postgres: a duplicate primary key is a 23505 unique violation. */
  insert(record: T): Promise<void> {
    if (this.store.has(record.id)) {
      return Promise.reject(
        Object.assign(new Error('duplicate key'), { code: '23505' }),
      );
    }
    return this.save(record).then(() => undefined);
  }

  remove(id: string): void {
    this.store.delete(id);
  }
}

const actor: AuditActor = { name: 'A. Bandara', role: 'Administrator', sub: 1 };

describe('AuditService', () => {
  it('records an entry with the actor and payload, formatting a running id', async () => {
    const repo = new FakeRepository<AuditLogEntity>();
    const service = new AuditService(
      repo as unknown as Repository<AuditLogEntity>,
    );

    await service.record(actor, {
      action: 'Updated grade rates',
      module: 'Administration',
      record: 'GR-2026-0004',
      details: 'Super Rs. 190/kg · Normal Rs. 98/kg',
    });

    const rows = await service.list({ factoryId: 1 });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: 'AUD-00001',
      user: 'A. Bandara',
      role: 'Administrator',
      action: 'Updated grade rates',
      module: 'Administration',
      record: 'GR-2026-0004',
    });
  });

  it('increments the id sequence across records', async () => {
    const repo = new FakeRepository<AuditLogEntity>();
    const service = new AuditService(
      repo as unknown as Repository<AuditLogEntity>,
    );

    await service.record(actor, { action: 'A', module: 'Reports' });
    await service.record(actor, { action: 'B', module: 'Reports' });

    const rows = await service.list({ factoryId: 1 });
    // list() is newest-first; both ids assigned in order
    expect(rows.map((r) => r.id).sort()).toEqual(['AUD-00001', 'AUD-00002']);
  });

  it('swallows a repository failure so the business mutation is never broken', async () => {
    const throwing = {
      count: () => Promise.reject(new Error('db down')),
      create: () => ({}),
      save: () => Promise.reject(new Error('db down')),
    } as unknown as Repository<AuditLogEntity>;
    const service = new AuditService(throwing);

    // Must resolve, not reject — the mutation-safety contract.
    await expect(
      service.record(actor, { action: 'X', module: 'Collection' }),
    ).resolves.toBeUndefined();
  });

  it('filters by module and search term', async () => {
    const repo = new FakeRepository<AuditLogEntity>();
    const service = new AuditService(
      repo as unknown as Repository<AuditLogEntity>,
    );

    await service.record(actor, {
      action: 'Processed settlement run',
      module: 'Estate Owner',
      details: 'June 2026',
    });
    await service.record(actor, {
      action: 'Logged expense',
      module: 'Reports',
    });

    expect(
      await service.list({ factoryId: 1, module: 'Reports' }),
    ).toHaveLength(1);
    expect(
      await service.list({ factoryId: 1, search: 'settlement' }),
    ).toHaveLength(1);
    expect(
      await service.list({ factoryId: 1, search: 'nomatch' }),
    ).toHaveLength(0);
  });

  it('lists only the asking factory’s rows (F6)', async () => {
    const repo = new FakeRepository<AuditLogEntity>();
    const service = new AuditService(
      repo as unknown as Repository<AuditLogEntity>,
    );
    await service.record(actor, { action: 'Ours', module: 'Reports' });
    await repo.save({
      id: 'AUD-00099',
      action: 'Theirs',
      module: 'Reports',
      userName: 'B. Other',
      role: 'Administrator',
      factoryId: 2,
    } as AuditLogEntity);
    expect((await service.list({ factoryId: 1 })).map((r) => r.action)).toEqual(
      ['Ours'],
    );
    expect(
      (await service.list({ factoryId: 2, search: 'ours' })).map(
        (r) => r.action,
      ),
    ).toEqual([]);
  });

  it('retries with the next id when count()+1 collides (a row was removed, or two writes raced)', async () => {
    const repo = new FakeRepository<AuditLogEntity>();
    const service = new AuditService(
      repo as unknown as Repository<AuditLogEntity>,
    );
    await service.record(actor, { action: 'A', module: 'Reports' });
    await service.record(actor, { action: 'B', module: 'Reports' });
    repo.remove('AUD-00001'); // count is now 1 → next guess AUD-00002 already exists
    await service.record(actor, { action: 'C', module: 'Reports' });
    const rows = await service.list({ factoryId: 1 });
    expect(rows.map((r) => r.id).sort()).toEqual(['AUD-00002', 'AUD-00003']);
    expect(rows.find((r) => r.action === 'C')?.id).toBe('AUD-00003');
  });

  it('stores structured before / after and the reason', async () => {
    const repo = new FakeRepository<AuditLogEntity>();
    const service = new AuditService(
      repo as unknown as Repository<AuditLogEntity>,
    );
    await service.record(actor, {
      action: 'Changed user role',
      module: 'Administration',
      before: { role: 'Officer' },
      after: { role: 'Manager' },
      reason: 'Promoted',
    });
    const [row] = await service.list({ factoryId: 1 });
    expect(row).toMatchObject({
      before: { role: 'Officer' },
      after: { role: 'Manager' },
      reason: 'Promoted',
    });
  });

  it("writes inside the caller's transaction, each statement in its own savepoint", async () => {
    const base = new FakeRepository<AuditLogEntity>();
    const tx = new FakeRepository<AuditLogEntity>();
    // a nested manager.transaction is a SAVEPOINT in TypeORM
    type Run = (m: unknown) => Promise<unknown>;
    const manager: { transaction: jest.Mock; getRepository: () => unknown } = {
      transaction: jest.fn((run: Run) => run(manager)),
      getRepository: () => tx,
    };
    const savepoint = manager.transaction;
    const service = new AuditService(
      base as unknown as Repository<AuditLogEntity>,
    );

    await service.record(
      actor,
      { action: 'Approved pay change', module: 'Employee' },
      manager as never,
    );

    expect(await tx.count()).toBe(1);
    expect(await base.count()).toBe(0);
    expect(savepoint).toHaveBeenCalledTimes(2); // count, then insert
  });

  it('a failed write inside a transaction is swallowed, so the decision still commits', async () => {
    const base = new FakeRepository<AuditLogEntity>();
    const failing = {
      count: () => Promise.resolve(0),
      insert: () => Promise.reject(new Error('audit table locked')),
    };
    const manager = {
      transaction: (run: (m: unknown) => Promise<unknown>) => run(manager),
      getRepository: () => failing,
    };
    const service = new AuditService(
      base as unknown as Repository<AuditLogEntity>,
    );

    await expect(
      service.record(
        actor,
        { action: 'X', module: 'Employee' },
        manager as never,
      ),
    ).resolves.toBeUndefined();
  });

  describe('recordOrThrow (money decisions: fail-closed)', () => {
    const managerOver = (repo: object) => {
      const manager = {
        transaction: (run: (m: unknown) => Promise<unknown>) => run(manager),
        getRepository: () => repo,
      };
      return manager;
    };

    it('writes the entry through the given transaction', async () => {
      const base = new FakeRepository<AuditLogEntity>();
      const tx = new FakeRepository<AuditLogEntity>();
      const service = new AuditService(
        base as unknown as Repository<AuditLogEntity>,
      );

      await service.recordOrThrow(
        actor,
        { action: 'Approved salary advance', module: 'Employee' },
        managerOver(tx) as never,
      );

      expect(await tx.count()).toBe(1);
      expect(await base.count()).toBe(0);
    });

    it('a failed write throws, so the decision is cancelled', async () => {
      const failing = {
        count: () => Promise.resolve(0),
        insert: () => Promise.reject(new Error('audit table locked')),
      };
      const service = new AuditService(
        new FakeRepository<AuditLogEntity>() as unknown as Repository<AuditLogEntity>,
      );

      await expect(
        service.recordOrThrow(
          actor,
          { action: 'Approved salary advance', module: 'Employee' },
          managerOver(failing) as never,
        ),
      ).rejects.toThrow('audit table locked');
    });

    it('still retries an id collision before giving up', async () => {
      const tx = new FakeRepository<AuditLogEntity>();
      const service = new AuditService(
        new FakeRepository<AuditLogEntity>() as unknown as Repository<AuditLogEntity>,
      );
      // AUD-0001 is taken by a row the count doesn't see (e.g. a concurrent write)
      await tx.save({ id: 'AUD-0001' } as AuditLogEntity);
      const counting = {
        count: () => Promise.resolve(0),
        insert: (r: AuditLogEntity) => tx.insert(r),
      };

      await service.recordOrThrow(
        actor,
        { action: 'Processed payroll run', module: 'Employee' },
        managerOver(counting) as never,
      );

      expect(await tx.count()).toBe(2);
    });
  });
});
