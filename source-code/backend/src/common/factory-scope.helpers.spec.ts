import { NotFoundException } from '@nestjs/common';
import type { DataSource, EntityManager, Repository } from 'typeorm';
import {
  factoryCacheKey,
  loadOwned,
  loadOwnedForUpdate,
  runPerFactory,
  scopedWhere,
} from './factory-scope.helpers';

interface Row {
  id: number;
  factoryId: number | null;
  name?: string;
}

const rows: Row[] = [
  { id: 1, factoryId: 1, name: 'A-1' },
  { id: 2, factoryId: 2, name: 'B-2' },
];

function fakeRepo() {
  const findOne = jest.fn(({ where }: { where: Partial<Row> }) =>
    Promise.resolve(
      rows.find((r) => r.id === where.id && r.factoryId === where.factoryId) ??
        null,
    ),
  );
  return { repo: { findOne } as unknown as Repository<Row>, findOne };
}

describe('scopedWhere', () => {
  it('adds the factory to a plain where', () => {
    expect(scopedWhere<Row>(3, { name: 'x' })).toEqual({
      name: 'x',
      factoryId: 3,
    });
  });

  it('adds the factory to every alternative', () => {
    expect(scopedWhere<Row>(3, [{ id: 1 }, { name: 'x' }])).toEqual([
      { id: 1, factoryId: 3 },
      { name: 'x', factoryId: 3 },
    ]);
  });

  it('a factoryId in the given where is overridden, never trusted', () => {
    expect(scopedWhere<Row>(3, { factoryId: 9 })).toEqual({ factoryId: 3 });
  });
});

describe('loadOwned', () => {
  it("returns the caller's own row", async () => {
    const { repo } = fakeRepo();
    await expect(loadOwned(repo, 1, 1)).resolves.toMatchObject({ name: 'A-1' });
  });

  it("answers another factory's row exactly like a missing one (404)", async () => {
    const { repo } = fakeRepo();
    const other = loadOwned(repo, 2, 1, 'Route not found.');
    const missing = loadOwned(repo, 99, 1, 'Route not found.');
    await expect(other).rejects.toThrow(NotFoundException);
    await expect(other).rejects.toThrow('Route not found.');
    await expect(missing).rejects.toThrow('Route not found.');
  });
});

describe('loadOwnedForUpdate', () => {
  it('locks the row with the factory in the same query', async () => {
    const { repo, findOne } = fakeRepo();
    const manager = {
      getRepository: () => repo,
    } as unknown as EntityManager;
    await expect(
      loadOwnedForUpdate<Row>(manager, 'Row', 1, 1),
    ).resolves.toMatchObject({ id: 1 });
    expect(findOne).toHaveBeenCalledWith({
      where: { id: 1, factoryId: 1 },
      lock: { mode: 'pessimistic_write' },
    });
    await expect(loadOwnedForUpdate<Row>(manager, 'Row', 2, 1)).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('runPerFactory', () => {
  function fakeDataSource(ids: number[]) {
    const transaction = jest.fn((fn: (m: EntityManager) => Promise<unknown>) =>
      fn({} as EntityManager),
    );
    const ds = {
      query: jest.fn(() => Promise.resolve(ids.map((id) => ({ id })))),
      transaction,
    } as unknown as DataSource;
    return { ds, transaction };
  }

  it("runs each factory in its own transaction; one factory's failure doesn't stop the others", async () => {
    const { ds, transaction } = fakeDataSource([1, 2, 3]);
    const warn = jest.fn();
    const seen: number[] = [];
    const out = await runPerFactory(
      'grading-tick',
      ds,
      (_m, factoryId) => {
        seen.push(factoryId);
        if (factoryId === 2) return Promise.reject(new Error('boom'));
        return Promise.resolve(factoryId * 10);
      },
      { warn },
    );
    expect(seen).toEqual([1, 2, 3]);
    expect(transaction).toHaveBeenCalledTimes(3);
    expect(out).toEqual([
      { factoryId: 1, ok: true, result: 10 },
      { factoryId: 2, ok: false, error: 'boom' },
      { factoryId: 3, ok: true, result: 30 },
    ]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      'grading-tick failed for factory #2: boom',
    );
  });

  it('does nothing when there are no factories', async () => {
    const { ds, transaction } = fakeDataSource([]);
    await expect(
      runPerFactory('x', ds, () => Promise.resolve(1), { warn: jest.fn() }),
    ).resolves.toEqual([]);
    expect(transaction).not.toHaveBeenCalled();
  });
});

describe('factoryCacheKey', () => {
  it('puts the factory first', () => {
    expect(factoryCacheKey(2, 'settings', 'grading')).toBe(
      'f:2:settings:grading',
    );
    expect(factoryCacheKey(1, 'dashboard', 2026, 12)).toBe(
      'f:1:dashboard:2026:12',
    );
  });

  it('refuses a key without a real factory or a name', () => {
    expect(() => factoryCacheKey(0, 'x')).toThrow();
    expect(() => factoryCacheKey(Number.NaN, 'x')).toThrow();
    expect(() => factoryCacheKey(1.5, 'x')).toThrow();
    expect(() => factoryCacheKey(1)).toThrow();
  });
});
