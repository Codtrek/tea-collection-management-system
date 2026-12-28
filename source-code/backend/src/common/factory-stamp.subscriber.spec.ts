import { Logger } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DataSource, InsertEvent } from 'typeorm';
import {
  factoryScopeStorage,
  type FactoryScopeContext,
  type ScopeKind,
} from '../auth/factory-scope';
import {
  FACTORY_STAMP_RULES,
  FactoryStampSubscriber,
} from './factory-stamp.subscriber';

type Row = Record<string, unknown>;

describe('FactoryStampSubscriber', () => {
  const subscribers: unknown[] = [];
  const sub = () =>
    new FactoryStampSubscriber({ subscribers } as unknown as DataSource);
  const warn = jest
    .spyOn(Logger.prototype, 'warn')
    .mockImplementation(() => undefined);
  beforeEach(() => warn.mockClear());
  afterAll(() => warn.mockRestore());

  /** `links`: table in the lookup query → id → factory. */
  const insert = async (
    table: string,
    entity: Row,
    links: Record<string, Record<number, number | null>> = {},
    s = sub(),
  ) => {
    const queries: string[] = [];
    await s.beforeInsert({
      metadata: { tableName: table },
      entity,
      queryRunner: {
        query: (sql: string, [id]: [number]) => {
          const from = /FROM (\w+)/.exec(sql.replace(/\s+/g, ' '))![1];
          queries.push(from);
          const f = links[from]?.[id];
          return Promise.resolve(f === undefined ? [] : [{ factory_id: f }]);
        },
      },
    } as unknown as InsertEvent<Row>);
    return { row: entity, queries };
  };
  const asCaller = <T>(
    kind: ScopeKind,
    actorFactoryId: number | undefined,
    fn: () => Promise<T>,
  ) =>
    factoryScopeStorage.run(
      {
        route: 'POST /x',
        kind,
        area: undefined,
        actorFactoryId,
        crossFactoryReads: new Map(),
        allowed: 0,
      } satisfies FactoryScopeContext,
      fn,
    );

  it("takes the parent row's factory, even when the caller is in another one", async () => {
    const { row } = await asCaller('factory', 2, () =>
      insert('employee_attendance', { employeeId: 7 }, { employees: { 7: 1 } }),
    );
    expect(row.factoryId).toBe(1);
  });

  it('tries the links in order and stops at the first factory', async () => {
    const { row, queries } = await insert(
      'tea_collection_records',
      { routeId: null, agentId: 5, estateId: 9 },
      {
        collection_agents: { 5: 3 },
        estate_factory_memberships: { 9: 4 },
      },
    );
    expect(row.factoryId).toBe(3);
    expect(queries).toEqual(['collection_agents']);
  });

  it.each(['factory', 'agent'] as const)(
    "falls back to the caller's factory on a %s route",
    async (kind) => {
      const { row } = await asCaller(kind, 2, () =>
        insert('fertilizer_batches', {}),
      );
      expect(row.factoryId).toBe(2);
      expect(warn).not.toHaveBeenCalled();
    },
  );

  it.each(['owner', 'platform', 'public', 'self'] as const)(
    'never uses a caller on a %s route',
    async (kind) => {
      const { row } = await asCaller(kind, 2, () =>
        insert('fertilizer_batches', {}),
      );
      expect(row.factoryId).toBeUndefined();
    },
  );

  it('keeps a factory the service already set', async () => {
    const { row, queries } = await insert(
      'settlements',
      { factoryId: 8, routeId: 1 },
      { routes: { 1: 1 } },
    );
    expect(row.factoryId).toBe(8);
    expect(queries).toEqual([]);
  });

  it('leaves shared rows empty: Poya and public holidays', async () => {
    await asCaller('factory', 1, async () => {
      for (const [table, row] of [
        ['holidays', { type: 'poya', createdByUserId: 3 }],
        ['holidays', { type: 'public', createdByUserId: 3 }],
      ] as const) {
        const out = await insert(table, { ...row });
        expect(out.row).not.toHaveProperty('factoryId');
      }
      const closure = await insert('holidays', { type: 'closure' });
      expect(closure.row.factoryId).toBe(1);
      // a role pay rate is the caller's factory's own (M2)
      const role = await insert('pay_rates', { scope: 'role', role: 'Driver' });
      expect(role.row.factoryId).toBe(1);
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it('saves a row it cannot place, and warns once a minute per table with no ids', async () => {
    const s = sub();
    await insert('employees', { userId: 4 }, {}, s);
    await insert('employees', { userId: 5 }, {}, s);
    await insert('audit_logs', { userId: null }, {}, s);
    await insert('estate_documents', { estateId: 6 }, {}, s);
    expect(warn.mock.calls).toEqual([['A new employees row has no factory.']]);
  });

  it('ignores tables without a rule, names from Object.prototype included', async () => {
    await asCaller('factory', 1, async () => {
      expect((await insert('users', {})).row).toEqual({});
      expect((await insert('constructor', {})).row).toEqual({});
    });
  });

  it('covers exactly the tables that migration FactoryOnEveryRecord fills', () => {
    const src = readFileSync(
      join(__dirname, '../migrations/1798276200570-FactoryOnEveryRecord.ts'),
      'utf8',
    );
    const block = /const TABLES[^{]*\{([^}]*)\}/.exec(src)![1];
    const tables = [...block.matchAll(/^\s*(\w+):/gm)].map((m) => m[1]);
    expect(tables).toHaveLength(23);
    expect(Object.keys(FACTORY_STAMP_RULES).sort()).toEqual(tables.sort());
  });
});
