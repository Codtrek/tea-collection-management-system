/**
 * A calendar date (YYYY-MM-DD) `days` from today (negative: in the past), for test data that must
 * stay in the future, or in the past, whatever day the tests run on. Use it where the code under
 * test reads the real clock (`new Date()`), so a fixed date can't expire under the test later.
 * Keep the margin wide (weeks, not days): the day is taken in UTC, the factory's day may differ by one.
 */
export function daysFromToday(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}
