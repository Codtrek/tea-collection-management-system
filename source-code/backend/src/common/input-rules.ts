import { ValidateBy, type ValidationOptions } from 'class-validator';
import { localDate } from '../dispatch/dispatch-map';
import { fmtLimit, INPUT_LIMITS } from './input-limits';

/**
 * The shared input checks (bug hunt #288, PR B): a real date, a date that has already happened,
 * text that isn't only spaces, an amount of money, an upper limit. Each is a plain function
 * (for services) and a class-validator decorator (for DTOs), with one clear message.
 *
 * "Today" is the date in Sri Lanka (`localDate`), never the server's UTC date.
 */

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** 'YYYY-MM-DD' and a day that exists (2026-02-31 does not). */
export function isRealDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DAY.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Why a date of something that already happened is refused, or null. */
export function pastDateError(
  value: unknown,
  label: string,
  now: Date = new Date(),
): string | null {
  if (!isRealDate(value)) return `${label} must be a real date (YYYY-MM-DD).`;
  if (value < INPUT_LIMITS.earliestDate) {
    return `${label} can't be before 1 Jan 2000.`;
  }
  if (value > localDate(now)) return `${label} can't be in the future.`;
  return null;
}

/** Why a date that may be in the future (a holiday, an expiry) is refused, or null. */
export function realDateError(value: unknown, label: string): string | null {
  if (!isRealDate(value)) return `${label} must be a real date (YYYY-MM-DD).`;
  if (value < INPUT_LIMITS.earliestDate) {
    return `${label} can't be before 1 Jan 2000.`;
  }
  return null;
}

/** Text with something in it besides spaces. */
export const isNotBlank = (value: unknown): boolean =>
  typeof value === 'string' && value.trim().length > 0;

/** Why an amount of money is refused, or null: at least Rs 1, at most 2 decimals, at most `max`. */
export function moneyError(
  value: unknown,
  label: string,
  max: number,
): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return `${label} must be a number.`;
  }
  if (Math.round(value * 100) / 100 !== value) {
    return `${label} can have at most 2 decimals.`;
  }
  if (value < INPUT_LIMITS.minMoneyRs) {
    return `${label} must be at least Rs ${fmtLimit(INPUT_LIMITS.minMoneyRs)}.`;
  }
  if (value > max) return `${label} can be at most Rs ${fmtLimit(max)}.`;
  return null;
}

/** Why a number is above its limit, or null ("Quantity can be at most 1,000,000 kg."). */
export function maxError(
  value: unknown,
  label: string,
  max: number,
  unit: string,
): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null; // the type check says it
  if (value > max) {
    return unit === 'Rs'
      ? `${label} can be at most Rs ${fmtLimit(max)}.`
      : `${label} can be at most ${fmtLimit(max)} ${unit}.`;
  }
  return null;
}

/** A decorator from a check that returns a message or null. */
function fromCheck(
  name: string,
  check: (value: unknown) => string | null,
  options?: ValidationOptions,
): PropertyDecorator {
  return ValidateBy(
    {
      name,
      validator: {
        validate: (value: unknown) => check(value) === null,
        defaultMessage: (args) => check(args?.value) ?? `${name} failed.`,
      },
    },
    options,
  );
}

/** A real date (YYYY-MM-DD) and nothing else: for edit forms, where an old value must still save. */
export const IsCalendarDate = (label: string, options?: ValidationOptions) =>
  fromCheck(
    'isCalendarDate',
    (v) =>
      isRealDate(v) ? null : `${label} must be a real date (YYYY-MM-DD).`,
    options,
  );

/** A real date (YYYY-MM-DD), not before 2000; may be in the future. */
export const IsRealDate = (label: string, options?: ValidationOptions) =>
  fromCheck('isRealDate', (v) => realDateError(v, label), options);

/** A real date, not before 2000 and not after today in Sri Lanka. */
export const IsPastDate = (label: string, options?: ValidationOptions) =>
  fromCheck('isPastDate', (v) => pastDateError(v, label), options);

/** Text that isn't empty or only spaces. */
export const NotBlank = (label: string, options?: ValidationOptions) =>
  fromCheck(
    'notBlank',
    (v) => (isNotBlank(v) ? null : `${label} can't be empty or only spaces.`),
    options,
  );

/** Money: at least Rs 1, at most 2 decimals, at most `max`. */
export const IsMoney = (
  label: string,
  max: number,
  options?: ValidationOptions,
) => fromCheck('isMoney', (v) => moneyError(v, label, max), options);

/** A number no bigger than `max` (in `unit`: 'kg', 'Rs', '%'). */
export const MaxAmount = (
  label: string,
  max: number,
  unit: string,
  options?: ValidationOptions,
) => fromCheck('maxAmount', (v) => maxError(v, label, max, unit), options);
