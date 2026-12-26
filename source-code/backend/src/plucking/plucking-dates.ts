/** The estate calendar is Sri Lanka's: "today" and the 7-day window are counted in Asia/Colombo. */
export function colomboToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Colombo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** `YYYY-MM-DD` plus `days` (may be negative). */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** A real calendar date (rejects 2026-02-30). */
export function isRealDate(date: string): boolean {
  const d = new Date(`${date}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === date;
}

/** How many days back a record can still be added, edited or deleted, when its day isn't returned. */
export const EDIT_WINDOW_DAYS = 7;

/** The longest range one records list returns. */
export const MAX_RANGE_DAYS = 93;
