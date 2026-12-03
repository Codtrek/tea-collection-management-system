import { labelToKey } from '../reports/reports-map';

const SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/**
 * EST-09's revenue trend: the last `count` settlement periods IN DATE ORDER, labelled with their
 * year ("Oct 2026"). Settlement periods are labels ("September 2025"), so sorting them as text
 * put them in alphabetical order — the chart showed the alphabetically last six (several
 * Septembers of different years, all labelled "Sep").
 */
export function revenueTrendOf(
  revenueByPeriod: Map<string, number>,
  count = 6,
): Array<{ month: string; revenue: number }> {
  return [...revenueByPeriod.entries()]
    .map(([period, revenue]) => ({ key: labelToKey(period), revenue }))
    .filter((p) => p.key !== '')
    .sort((a, b) => a.key.localeCompare(b.key))
    .slice(-count)
    .map(({ key, revenue }) => ({
      month: `${SHORT[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`,
      revenue: Math.round(revenue),
    }));
}
