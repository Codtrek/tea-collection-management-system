import type { FertilizerItemPriceEntity } from '../fertilizer/fertilizer-item-price.entity';
import { DEMO_FERTILIZER_ITEM, demoPriceSnapshot } from './demo-price';

const price = (
  id: number,
  effectiveDate: string,
  ratePerKg: string,
  extra: Partial<FertilizerItemPriceEntity> = {},
) =>
  ({
    id,
    item: DEMO_FERTILIZER_ITEM,
    ratePerKg,
    effectiveDate,
    cancelledAt: null,
    ...extra,
  }) as FertilizerItemPriceEntity;

/* The demo inserts its fertilizer requests already approved, so it fixes the price the way
   approval does: the price in force on the day it was decided, never today's. */
describe('demoPriceSnapshot', () => {
  const prices = [
    price(1, '2026-01-01', '90.00'),
    price(2, '2026-10-01', '95.00'),
    price(3, '2026-12-01', '99.00', { cancelledAt: new Date('2026-11-20') }),
    price(4, '2026-01-01', '30.00', { item: 'Dolomite' }),
  ];

  it('takes the price in force on the day the request was decided', () => {
    expect(
      demoPriceSnapshot(prices, DEMO_FERTILIZER_ITEM, '2026-08-14'),
    ).toEqual({
      rate_per_kg: '90.00',
      price_id: 1,
    });
    expect(
      demoPriceSnapshot(prices, DEMO_FERTILIZER_ITEM, '2026-10-01'),
    ).toEqual({
      rate_per_kg: '95.00',
      price_id: 2,
    });
  });

  it('never takes a cancelled price, nor another item’s', () => {
    expect(
      demoPriceSnapshot(prices, DEMO_FERTILIZER_ITEM, '2026-12-27'),
    ).toEqual({
      rate_per_kg: '95.00',
      price_id: 2,
    });
    expect(demoPriceSnapshot(prices, 'Dolomite', '2026-12-27').price_id).toBe(
      4,
    );
  });

  it('stops with a clear message when there is no price yet', () => {
    expect(() =>
      demoPriceSnapshot(prices, DEMO_FERTILIZER_ITEM, '2025-12-31'),
    ).toThrow(/No price for "Urea Fertilizer" on 2025-12-31.*npm run seed/);
    expect(() =>
      demoPriceSnapshot([], DEMO_FERTILIZER_ITEM, '2026-08-14'),
    ).toThrow(/No price/);
  });
});
