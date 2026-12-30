import { readFileSync } from 'fs';
import { BUNDLED_HOLIDAYS, holidayRows } from './seed-holidays';

const ics = readFileSync(BUNDLED_HOLIDAYS, 'utf8');

describe('seed:holidays — the bundled 2026 file, offline', () => {
  const rows = holidayRows(ics, []);

  it('gives seed:demo a Poya or public holiday in every month it needs (May–Nov 2026)', () => {
    for (const m of [
      '2026-05',
      '2026-06',
      '2026-07',
      '2026-08',
      '2026-09',
      '2026-10',
      '2026-11',
    ]) {
      expect(rows.some((r) => r.date.startsWith(m))).toBe(true);
    }
  });

  it('saves what the portal suggests: a Poya day every month, typed poya or public only', () => {
    const poyaMonths = new Set(
      rows.filter((r) => r.type === 'poya').map((r) => r.date.slice(0, 7)),
    );
    expect(poyaMonths.size).toBe(12);
    expect(new Set(rows.map((r) => r.type))).toEqual(
      new Set(['poya', 'public']),
    );
    expect(rows.every((r) => r.date.startsWith('2026-'))).toBe(true);
  });

  it('skips a holiday already imported (same UID), so it can run again', () => {
    const again = holidayRows(
      ics,
      rows.map((r, i) => ({
        id: i + 1,
        date: r.date,
        name: r.name,
        type: r.type,
        source: 'file' as const,
        externalUid: r.uid,
        cancelled: false,
      })),
    );
    expect(again).toEqual([]);
  });
});
