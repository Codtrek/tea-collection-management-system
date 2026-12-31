/**
 * The price a demo fertilizer request was approved at. The factory fixes Rs/kg on a request when
 * it approves it (`rate_per_kg` + `price_id`); a delivery is charged from that snapshot and is
 * refused without one. The demo inserts its requests already approved, so it takes the snapshot
 * the same way approval does: the real `pickPrice` rule, on the day it was decided.
 */
import type { FertilizerItemPriceEntity } from '../fertilizer/fertilizer-item-price.entity';
import { pickPrice } from '../fertilizer/fertilizer-request.service';

/** What the demo asks for: the request table's default item. */
export const DEMO_FERTILIZER_ITEM = 'Urea Fertilizer';

export interface DemoPriceSnapshot {
  rate_per_kg: string;
  price_id: number;
}

interface Queryable {
  query<R>(sql: string, args?: unknown[]): Promise<{ rows: R[] }>;
}

/**
 * Every item price of the factory, once (dates as text: the `pg` driver would turn a DATE into a
 * local Date). Each factory keeps its own prices.
 */
export async function loadDemoPrices(
  db: Queryable,
  factoryId: number,
): Promise<FertilizerItemPriceEntity[]> {
  const { rows } = await db.query<{
    id: number;
    item: string;
    rate_per_kg: string;
    effective_date: string;
    cancelled_at: Date | null;
  }>(
    `SELECT id, item, rate_per_kg, effective_date::text AS effective_date, cancelled_at
       FROM fertilizer_item_prices
      WHERE factory_id = $1`,
    [factoryId],
  );
  return rows.map(
    (r) =>
      ({
        id: r.id,
        item: r.item,
        ratePerKg: r.rate_per_kg,
        effectiveDate: r.effective_date,
        cancelledAt: r.cancelled_at,
      }) as FertilizerItemPriceEntity,
  );
}

/** The price in force for `item` on `decidedOn` ('YYYY-MM-DD'), as approval would fix it. */
export function demoPriceSnapshot(
  prices: readonly FertilizerItemPriceEntity[],
  item: string,
  decidedOn: string,
): DemoPriceSnapshot {
  const price = pickPrice(
    prices.filter((p) => p.item === item),
    decidedOn,
  );
  if (!price) {
    throw new Error(
      `No price for "${item}" on ${decidedOn}, so the demo can't approve its fertilizer requests. Run \`npm run seed\` first (it sets the opening prices).`,
    );
  }
  return { rate_per_kg: price.ratePerKg, price_id: price.id };
}
