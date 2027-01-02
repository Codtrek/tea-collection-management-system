import { ConflictException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import {
  BUSINESS_ID_LOCK,
  BUSINESS_ID_TRIES,
  freeBusinessId,
} from './business-id';

class Row {
  id!: string;
}

/** A manager whose table already holds `existing`; records the raw statements it is sent. */
function managerWith(existing: string[]) {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const m = {
    query: (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      return Promise.resolve([]);
    },
    getRepository: () => ({
      findOne: ({ where }: { where: { id: string } }) =>
        Promise.resolve(existing.includes(where.id) ? { id: where.id } : null),
    }),
  };
  return { m: m as unknown as EntityManager, queries };
}

const picks = (...xs: number[]) => {
  let i = 0;
  return () => xs[i++];
};

describe('freeBusinessId', () => {
  it('gives <prefix>-NNNNN, five digits with leading zeros', async () => {
    const { m } = managerWith([]);
    const id = await freeBusinessId(m, Row, 'EADV-2027', { pick: picks(42) });
    expect(id).toBe('EADV-2027-00042');
    expect(id).toMatch(/^EADV-\d{4}-\d{5}$/);
  });

  it('takes the transaction lock for its prefix before it picks', async () => {
    const { m, queries } = managerWith([]);
    await freeBusinessId(m, Row, 'PR', { pick: picks(1) });
    expect(queries).toEqual([
      {
        sql: 'SELECT pg_advisory_xact_lock($1, hashtext($2))',
        params: [BUSINESS_ID_LOCK, 'PR'],
      },
    ]);
  });

  it('never picks a reference already in the table, in any format', async () => {
    const { m } = managerWith(['EADV-2027-00005', 'EADV-2027-0031']);
    const id = await freeBusinessId(m, Row, 'EADV-2027', {
      pick: picks(5, 5, 7),
    });
    expect(id).toBe('EADV-2027-00007');
  });

  it('never picks one already picked in the same run (taken), and adds its own', async () => {
    const { m } = managerWith([]);
    const taken = new Set<string>();
    const pick = picks(3, 3, 4);
    const a = await freeBusinessId(m, Row, 'PR', { taken, pick });
    const b = await freeBusinessId(m, Row, 'PR', { taken, pick });
    expect([a, b]).toEqual(['PR-00003', 'PR-00004']);
    expect([...taken]).toEqual(['PR-00003', 'PR-00004']);
  });

  it('gives up with a clear 409, not a database error, when every try is taken', async () => {
    const { m } = managerWith(['PR-00009']);
    await expect(
      freeBusinessId(m, Row, 'PR', { pick: () => 9 }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(BUSINESS_ID_TRIES).toBe(50);
  });

  it('without a pick function, draws random five-digit numbers', async () => {
    const { m } = managerWith([]);
    const ids = new Set<string>();
    for (let i = 0; i < 20; i++) {
      ids.add(await freeBusinessId(m, Row, 'EMP-ADV', { taken: ids }));
    }
    expect(ids.size).toBe(20);
    for (const id of ids) expect(id).toMatch(/^EMP-ADV-\d{5}$/);
  });
});
