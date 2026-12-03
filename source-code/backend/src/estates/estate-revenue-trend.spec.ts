import { revenueTrendOf } from './estate-revenue-trend';

describe("EST-09 revenue trend (an estate's processed settlements by period)", () => {
  it('takes the last six periods by date, not alphabetically, and labels each with its year', () => {
    const byPeriod = new Map<string, number>([
      ['September 2019', 10],
      ['September 2024', 20],
      ['September 2025', 30],
      ['March 2026', 40],
      ['April 2026', 50],
      ['May 2026', 60],
      ['June 2026', 70],
      ['July 2026', 80.6],
    ]);
    expect(revenueTrendOf(byPeriod)).toEqual([
      { month: 'Sep 2025', revenue: 30 },
      { month: 'Mar 2026', revenue: 40 },
      { month: 'Apr 2026', revenue: 50 },
      { month: 'May 2026', revenue: 60 },
      { month: 'Jun 2026', revenue: 70 },
      { month: 'Jul 2026', revenue: 81 },
    ]);
  });

  it('crosses a year in order, and ignores a period it cannot read', () => {
    const byPeriod = new Map<string, number>([
      ['January 2027', 2],
      ['December 2026', 1],
      ['Q4 2026', 99],
    ]);
    expect(revenueTrendOf(byPeriod).map((p) => p.month)).toEqual([
      'Dec 2026',
      'Jan 2027',
    ]);
  });
});
