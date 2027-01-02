import { batchDatesError, movementInputError } from './stock-input-rules';

describe('stock input rules (bug hunt #288)', () => {
  it('a batch expires after the day it was received', () => {
    expect(batchDatesError('2026-05-01', '2026-05-02')).toBeNull();
    expect(batchDatesError('2026-05-01', '2026-05-01')).toMatch(
      /Expiry date must be after/,
    );
    expect(batchDatesError('2026-05-01', '2025-01-01')).toMatch(
      /Expiry date must be after/,
    );
  });

  it('Record incoming → new batch: the movement date is the received date', () => {
    const base = {
      type: 'Incoming' as const,
      date: '2026-05-01',
      quantityKg: 10,
    };
    expect(movementInputError({ ...base, expiryDate: '2026-04-30' })).toMatch(
      /Expiry date must be after/,
    );
    // a top-up of an existing batch has no expiry of its own
    expect(
      movementInputError({
        ...base,
        batchId: 'FB-0001',
        expiryDate: '2020-01-01',
      }),
    ).toBeNull();
  });

  it('a stock-out charge must fit numeric(10,2)', () => {
    const out = {
      type: 'Outgoing' as const,
      batchId: 'FB-0001',
      date: '2026-05-01',
    };
    expect(
      movementInputError({ ...out, quantityKg: 999, ratePerKg: 100_000 }),
    ).toBeNull();
    expect(
      movementInputError({ ...out, quantityKg: 1000, ratePerKg: 100_000 }),
    ).toMatch(/can be at most Rs 99,999,999.99/);
    expect(movementInputError({ ...out, quantityKg: 1e6 })).toBeNull();
  });
});
