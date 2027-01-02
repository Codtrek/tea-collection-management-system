import type { Client } from 'pg';
import { FACTORY_STAMP_RULES } from '../common/factory-stamp.subscriber';

/** Rows that belong to no single factory, so they stay empty. */
const SHARED: Record<string, string> = {
  holidays: `AND type = 'closure'`,
};

/**
 * The seeds insert with plain SQL, which `FactoryStampSubscriber` doesn't see. This gives the
 * rows they just wrote their factory. Local seeds only: never a way to repair real data.
 */
export async function stampSeededRows(
  db: Client,
  factoryId: number,
): Promise<void> {
  for (const table of Object.keys(FACTORY_STAMP_RULES)) {
    if (table === 'audit_logs') continue;
    await db.query(
      `UPDATE ${table} SET factory_id = $1 WHERE factory_id IS NULL ${SHARED[table] ?? ''}`,
      [factoryId],
    );
  }
}

const seededFactory = new WeakMap<Client, number>();

/**
 * Since migration M3 (F8b) `factory_id` is required, so a seed row gets its factory before it is
 * inserted, by the same rule as `stampSeededRows`: the factory `npm run seed` made. A row that
 * names its factory, an audit row and a shared (non-closure) holiday are left as they are.
 */
export async function withSeededFactory(
  db: Client,
  table: string,
  row: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (
    !Object.hasOwn(FACTORY_STAMP_RULES, table) ||
    table === 'audit_logs' ||
    'factory_id' in row ||
    (table === 'holidays' && row.type !== 'closure')
  ) {
    return row;
  }
  let factoryId = seededFactory.get(db);
  if (factoryId === undefined) {
    factoryId = await seededFactoryId(db);
    seededFactory.set(db, factoryId);
  }
  return { ...row, factory_id: factoryId };
}

/** The factory `npm run seed` made: the oldest one. */
export async function seededFactoryId(db: Client): Promise<number> {
  const { rows } = await db.query<{ id: number }>(
    'SELECT id FROM factories ORDER BY id LIMIT 1',
  );
  return rows[0].id;
}
