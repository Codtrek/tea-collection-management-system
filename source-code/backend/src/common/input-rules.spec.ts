import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { INPUT_LIMITS } from './input-limits';
import {
  IsMoney,
  IsPastDate,
  IsRealDate,
  isRealDate,
  MaxAmount,
  maxError,
  moneyError,
  NotBlank,
  pastDateError,
  realDateError,
} from './input-rules';

// 31 Dec 2026, 20:00 UTC = 1 Jan 2027, 01:30 in Sri Lanka
const NEW_YEAR_IN_COLOMBO = new Date('2026-12-31T20:00:00Z');

describe('input rules (bug hunt #288, PR B)', () => {
  it('a real date is YYYY-MM-DD and a day that exists', () => {
    for (const ok of ['2026-02-28', '2028-02-29', '2000-01-01', '2026-12-31']) {
      expect(isRealDate(ok)).toBe(true);
    }
    for (const bad of [
      '2026-02-31',
      '2026-02-29', // not a leap year
      '2026-13-01',
      '2026-00-10',
      '2026-1-1',
      '2026-01-01T00:00:00Z',
      '',
      ' ',
      null,
      20260101,
    ]) {
      expect(isRealDate(bad)).toBe(false);
    }
  });

  it('something that already happened: not in the future (Sri Lanka), not before 2000', () => {
    const now = NEW_YEAR_IN_COLOMBO;
    // in Sri Lanka it is already 1 Jan 2027, though the UTC date is still 31 Dec
    expect(pastDateError('2027-01-01', 'Date', now)).toBeNull();
    expect(pastDateError('2027-01-02', 'Date', now)).toBe(
      "Date can't be in the future.",
    );
    expect(pastDateError('9999-12-31', 'Date', now)).toBe(
      "Date can't be in the future.",
    );
    expect(pastDateError('2000-01-01', 'Date', now)).toBeNull();
    expect(pastDateError('1999-12-31', 'Date', now)).toBe(
      "Date can't be before 1 Jan 2000.",
    );
    expect(pastDateError('1900-01-01', 'Date', now)).toMatch(/before 1 Jan/);
    expect(pastDateError('2026-02-31', 'Date', now)).toBe(
      'Date must be a real date (YYYY-MM-DD).',
    );
  });

  it('a date that may be ahead (holiday, expiry): real and from 2000', () => {
    expect(realDateError('2099-01-01', 'Expiry date')).toBeNull();
    expect(realDateError('2026-02-30', 'Expiry date')).toMatch(/real date/);
    expect(realDateError('1990-01-01', 'Expiry date')).toMatch(/before 1 Jan/);
  });

  it('money: at least Rs 1, at most 2 decimals, at most the limit', () => {
    expect(moneyError(1, 'Amount', 100)).toBeNull();
    expect(moneyError(99.99, 'Amount', 100)).toBeNull();
    expect(moneyError(100, 'Amount', 100)).toBeNull();
    expect(moneyError(0.001, 'Amount', 100)).toBe(
      'Amount can have at most 2 decimals.',
    );
    expect(moneyError(0.5, 'Amount', 100)).toBe(
      'Amount must be at least Rs 1.',
    );
    expect(moneyError(100.01, 'Amount', 100)).toBe(
      'Amount can be at most Rs 100.',
    );
    expect(moneyError(Number.NaN, 'Amount', 100)).toMatch(/number/);
    expect(moneyError('5', 'Amount', 100)).toMatch(/number/);
  });

  it('an upper limit gives one clear message with its unit', () => {
    expect(
      maxError(1_000_000, 'Quantity', INPUT_LIMITS.stockKg, 'kg'),
    ).toBeNull();
    expect(maxError(1e9, 'Quantity', INPUT_LIMITS.stockKg, 'kg')).toBe(
      'Quantity can be at most 1,000,000 kg.',
    );
    expect(maxError(1e12, 'Unit cost', INPUT_LIMITS.ratePerKg, 'Rs')).toBe(
      'Unit cost can be at most Rs 100,000.',
    );
  });

  it('the decorators give the same messages', () => {
    class Dto {
      @IsPastDate('Date') date!: string;
      @IsRealDate('Expiry') expiry!: string;
      @NotBlank('Reason') reason!: string;
      @IsMoney('Amount', 1000) amount!: number;
      @MaxAmount('Weight', 10, 'kg') weight!: number;
    }
    const errorsOf = (o: object) =>
      validateSync(plainToInstance(Dto, o)).flatMap((e) =>
        Object.values(e.constraints ?? {}),
      );
    expect(
      errorsOf({
        date: '2020-05-05',
        expiry: '2030-01-01',
        reason: 'Paid',
        amount: 10,
        weight: 5,
      }),
    ).toEqual([]);
    expect(
      errorsOf({
        date: '2026-02-31',
        expiry: '2026-02-30',
        reason: '   ',
        amount: 0.001,
        weight: 11,
      }),
    ).toEqual([
      'Date must be a real date (YYYY-MM-DD).',
      'Expiry must be a real date (YYYY-MM-DD).',
      "Reason can't be empty or only spaces.",
      'Amount can have at most 2 decimals.',
      'Weight can be at most 10 kg.',
    ]);
  });
});
