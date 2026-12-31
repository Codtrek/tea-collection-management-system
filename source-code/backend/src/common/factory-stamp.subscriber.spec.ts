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
    links: Record<string, Record<number | string, number | null>> = {},
    s = sub(),
  ) => {
    const queries: string[] = [];
    await s.beforeInsert({
      metadata: { tableName: table },
      entity,
      queryRunner: {
        query: (sql: string, [id]: [number | string]) => {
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

  it("a bank file line takes its file's factory; a choice its payment's", async () => {
    const line = await asCaller('factory', 2, () =>
      insert(
        'bank_payment_file_lines',
        { fileId: 4 },
        { bank_payment_files: { 4: 1 } },
      ),
    );
    expect(line.row.factoryId).toBe(1);
    const settled = await insert(
      'bank_payment_choices',
      { settlementId: 'S-1', payrollRunId: null },
      { settlements: { 'S-1': 3 } },
    );
    expect(settled.row.factoryId).toBe(3);
    const payslip = await insert(
      'bank_payment_choices',
      { settlementId: null, payrollRunId: 'PR-1' },
      { payroll_runs: { 'PR-1': 5 } },
    );
    expect(payslip.row.factoryId).toBe(5);
    expect(payslip.queries).toEqual(['payroll_runs']);
  });

  it("a bank file and the start month take the signed-in staff member's factory", async () => {
    for (const [table, property] of [
      ['bank_payment_files', 'createdByUserId'],
      ['bank_file_settings', 'setByUserId'],
    ] as const) {
      const { row } = await insert(
        table,
        { [property]: 8 },
        { factory_employees: { 8: 2 } },
      );
      expect(row.factoryId).toBe(2);
    }
  });

  it('covers the tables FactoryOnEveryRecord fills, and the later ones with a required factory', () => {
    const src = readFileSync(
      join(__dirname, '../migrations/1798276200570-FactoryOnEveryRecord.ts'),
      'utf8',
    );
    const block = /const TABLES[^{]*\{([^}]*)\}/.exec(src)![1];
    const tables = [...block.matchAll(/^\s*(\w+):/gm)].map((m) => m[1]);
    expect(tables).toHaveLength(23);
    // made after FactoryOnEveryRecord, each with factory_id NOT NULL
    const later = [
      'bank_file_settings',
      'bank_payment_choices',
      'bank_payment_file_lines',
      'bank_payment_files',
    ];
    expect(Object.keys(FACTORY_STAMP_RULES).sort()).toEqual(
      [...tables, ...later].sort(),
    );
  });
});
