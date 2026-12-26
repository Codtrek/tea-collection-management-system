import type { Client } from 'pg';
import { FACTORY_STAMP_RULES } from '../common/factory-stamp.subscriber';

/** Rows that belong to no single factory, so they stay empty. */
const SHARED: Record<string, string> = {
  pay_rates: `AND scope = 'employee'`,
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

/** The factory `npm run seed` made: the oldest one. */
export async function seededFactoryId(db: Client): Promise<number> {
  const { rows } = await db.query<{ id: number }>(
    'SELECT id FROM factories ORDER BY id LIMIT 1',
  );
  return rows[0].id;
}
