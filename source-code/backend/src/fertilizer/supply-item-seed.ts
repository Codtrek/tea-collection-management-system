import type { Client } from 'pg';

/**
 * #192, local seeds only: gives every factory an item for each name its batches, prices and
 * requests use (the same rules as the SupplyItems migration's backfill), skipping names it
 * already has. The seeds write those rows with plain SQL, so they run this after
 * `stampSeededRows` has given them their factory. Never a way to repair real data.
 */
export async function seedSupplyItemsFromNames(db: Client): Promise<number> {
  const { rowCount } = await db.query(`
    INSERT INTO supply_items (factory_id, name, kind, category, unit, active, created_by)
    SELECT n.factory_id,
           n.name,
           CASE WHEN n.beneficiary THEN 'Beneficiary' ELSE 'Fertilizer' END,
           CASE WHEN NOT n.beneficiary THEN NULL
                WHEN lower(n.name) = 'rice' THEN 'Rice'
                ELSE 'Other' END,
           coalesce((SELECT b.unit FROM fertilizer_batches b
                      WHERE b.factory_id = n.factory_id AND b.item = n.name
                        AND b.unit IN ('kg', 'bags')
                      GROUP BY b.unit ORDER BY count(*) DESC, b.unit LIMIT 1), 'kg'),
           true,
           'seed'
      FROM (SELECT u.factory_id, u.item AS name,
                   coalesce(bool_or(u.category = 'Beneficiary'), false) AS beneficiary
              FROM (SELECT factory_id, item, category FROM fertilizer_batches
                    UNION ALL SELECT factory_id, item, NULL FROM fertilizer_item_prices
                    UNION ALL SELECT factory_id, item, NULL FROM fertilizer_requests) u
             WHERE u.factory_id IS NOT NULL AND btrim(u.item) <> ''
             GROUP BY u.factory_id, u.item) n
     ORDER BY n.factory_id, lower(n.name)
    ON CONFLICT (factory_id, lower(btrim(name))) DO NOTHING`);
  return rowCount ?? 0;
}
