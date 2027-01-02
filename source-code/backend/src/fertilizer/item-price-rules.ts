import type { FertilizerItemPriceEntity } from './fertilizer-item-price.entity';

/** Latest price version whose effective date is on or before `date`. */
export function pickPrice(
  rows: readonly FertilizerItemPriceEntity[],
  date: string,
): FertilizerItemPriceEntity | null {
  return (
    rows
      // a cancelled scheduled price never applies (Administration-Addendum §5)
      .filter((r) => !r.cancelledAt && r.effectiveDate <= date)
      .sort(
        (a, b) => b.effectiveDate.localeCompare(a.effectiveDate) || b.id - a.id,
      )[0] ?? null
  );
}
