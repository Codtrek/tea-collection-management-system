/**
 * The one list of practical input limits (bug hunt #288, PR B). The server's checks read these,
 * and the portal gets the same numbers from `GET /settings/input-limits` — never copy a number
 * from here into the portal by hand.
 *
 * Each limit stays inside its column (e.g. numeric(10,2) holds up to 99,999,999.99), so a value
 * that is too big gets a clear 400 instead of a database error. A lower limit set in System
 * Settings (the advance limits) still applies on top of these.
 */
export const INPUT_LIMITS = {
  /** one delivery or exception, kg */
  weightKg: 10_000,
  /** one fertilizer batch or stock movement, kg */
  stockKg: 1_000_000,
  /** Rs per kg (or per unit): unit cost, rate, item price */
  ratePerKg: 100_000,
  /** Rs, a stock-out charge (rate × kg); fertilizer_charges.total_charge is numeric(10,2) */
  chargeRs: 99_999_999.99,
  /** Rs, one expense */
  expenseRs: 100_000_000,
  /** Rs, one salary or estate advance (and its installment) */
  advanceRs: 10_000_000,
  /** Rs, the smallest amount of money anyone enters */
  minMoneyRs: 1,
  /** %, the largest pay change in one go (also per rate for a Rs change) */
  payChangePct: 100,
  /** characters in a free-text note stored as text (no column limit) */
  notesChars: 1000,
  /** the earliest date anything can have happened */
  earliestDate: '2000-01-01',
} as const;

export type InputLimits = typeof INPUT_LIMITS;

/** "1,000,000" — for messages. */
export const fmtLimit = (n: number): string =>
  n.toLocaleString('en-US', { maximumFractionDigits: 2 });
