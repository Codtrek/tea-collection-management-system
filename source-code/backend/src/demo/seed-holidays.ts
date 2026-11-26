/**
 * Sri Lanka's Poya and public holidays from a saved calendar file, with no internet — LOCAL
 * DATABASE ONLY. seed:demo needs them (it never invents holiday dates), and a fresh database has
 * none: the portal's own import fetches Google's feed or takes an uploaded file by hand.
 *
 *   npm run seed:holidays                     the bundled 2026 file (Google's real feed, saved)
 *   npm run seed:holidays -- --file <path>    another .ics file, e.g. a later year's
 *
 * The rows are exactly what the portal's file import saves when every suggested row is ticked
 * (Holidays → Import → file): the same parser and suggestions (holidays/ical.ts,
 * import-rules.ts), source 'file', shared by every factory. A holiday already imported (same
 * UID) is skipped, so it can be run again. No audit row: it's a seed, like seed and seed:demo.
 */
import 'dotenv/config';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Client } from 'pg';
import { eventsInYear, parseIcs } from '../holidays/ical';
import {
  buildPreview,
  type ExistingHoliday,
  type PreviewRow,
} from '../holidays/import-rules';
import { assertLocalDatabaseUrl, assertLocalServer } from '../local-db-guard';

export const BUNDLED_HOLIDAYS = join(
  __dirname,
  '..',
  'holidays',
  'testing',
  'lk-holidays-2026.ics',
);
const IMPORTED_BY = 'Holiday file import (seed:holidays)';

/** The rows the portal would save from this file, year by year, given what's already there. */
export function holidayRows(
  ics: string,
  existing: ExistingHoliday[],
): PreviewRow[] {
  const events = parseIcs(ics);
  const years = [...new Set(events.map((e) => Number(e.date.slice(0, 4))))];
  return years
    .sort((a, b) => a - b)
    .flatMap((y) => buildPreview(eventsInYear(events, y), existing))
    .filter((r) => r.include);
}

/** Inserts the file's holidays that aren't there yet; returns what was added. */
export async function importHolidays(
  db: Client,
  ics: string,
): Promise<{ added: number; poya: number; public: number }> {
  const existing = await db.query<{
    id: number;
    date: string;
    name: string;
    type: ExistingHoliday['type'];
    source: ExistingHoliday['source'];
    external_uid: string | null;
    cancelled: boolean;
  }>(
    `SELECT id, to_char(date, 'YYYY-MM-DD') AS date, name, type, source, external_uid,
            cancelled_at IS NOT NULL AS cancelled
       FROM holidays`,
  );
  const rows = holidayRows(
    ics,
    existing.rows.map((h) => ({
      id: h.id,
      date: h.date,
      name: h.name,
      type: h.type,
      source: h.source,
      externalUid: h.external_uid,
      cancelled: h.cancelled,
    })),
  );
  for (const r of rows) {
    // the same values HolidayImportService.newHoliday saves for a confirmed file row
    await db.query(
      `INSERT INTO holidays (date, name, type, paid, work_allowed, applies_to, collection_stops,
                             created_by, source, external_uid, imported_at)
       VALUES ($1, $2, $3, NULL, NULL, 'all', false, $4, 'file', $5, now())`,
      [r.date, r.name.trim().slice(0, 100), r.type, IMPORTED_BY, r.uid],
    );
  }
  return {
    added: rows.length,
    poya: rows.filter((r) => r.type === 'poya').length,
    public: rows.filter((r) => r.type === 'public').length,
  };
}

async function main(): Promise<void> {
  assertLocalDatabaseUrl(process.env.DATABASE_URL);
  const i = process.argv.indexOf('--file');
  const file = i > 0 ? process.argv[i + 1] : BUNDLED_HOLIDAYS;
  if (!file) throw new Error('--file needs a path to an .ics file.');
  const ics = readFileSync(file, 'utf8');
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    await assertLocalServer(db);
    await db.query('BEGIN');
    const r = await importHolidays(db, ics);
    await db.query('COMMIT');
    console.log(
      r.added === 0
        ? 'Holidays: nothing new in the file (already imported).'
        : `Holidays: ${r.added} added (${r.poya} Poya, ${r.public} public).`,
    );
  } catch (err) {
    await db.query('ROLLBACK');
    console.error((err as Error).message);
    process.exitCode = 1;
  } finally {
    await db.end();
  }
}

if (require.main === module)
  main().catch((err: Error) => {
    console.error(err.message);
    process.exitCode = 1;
  });
