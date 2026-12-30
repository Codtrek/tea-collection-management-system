import { readFileSync } from 'fs';
import { Client } from 'pg';
import { assertLocalDatabaseUrl } from '../local-db-guard';
import { expectedReport, REPORT } from './seed-demo';

/*
  docs/demo-seed-expected.md must match what a freshly seeded database computes — so the doc can't
  drift silently when the seed or the formulas change. Opt-in, read-only (only SELECTs).

  The figures count every row in the database, demo rows and any rows already there, so run it
  on a FRESH database (never tea_dev or one you have used the app on), seeded on or after
  11 Nov 2026:

    createdb -h ::1 -p 5433 -U tea <fresh>
    npm run migration:run && npm run seed       (DATABASE_URL[_DIRECT] pointing at <fresh>)
    npm run seed:holidays                       (the saved 2026 calendar, no internet)
    npm run seed:demo
    DEMO_EXPECTED_CHECK_URL=postgresql://tea@localhost:5433/<fresh> npx jest demo-expected.check
    dropdb -h ::1 -p 5433 -U tea <fresh>

  A change on purpose: `npm run seed:demo -- --write-expected` rewrites the doc; commit it alone.
*/
const URL = process.env.DEMO_EXPECTED_CHECK_URL;

(URL ? describe : describe.skip)(
  'demo-seed-expected.md vs a fresh seed',
  () => {
    let db: Client;
    beforeAll(async () => {
      assertLocalDatabaseUrl(URL);
      db = new Client({ connectionString: URL });
      await db.connect();
    });
    afterAll(() => db?.end());

    it('the doc on disk is what this database computes', async () => {
      const [{ t }] = (
        await db.query<{ t: string | null }>(
          `SELECT to_regclass('public.demo_seed_rows') AS t`,
        )
      ).rows;
      expect(t).not.toBeNull(); // run seed:demo first

      const computed = await expectedReport(db);
      const onDisk = readFileSync(REPORT, 'utf8');
      if (computed === onDisk) return;
      // a readable difference: the rows only the doc has, and the rows only the seed has
      const lines = (text: string) => text.split('\n').filter((l) => l.trim());
      const [doc, seed] = [lines(onDisk), lines(computed)];
      expect({
        onlyInDoc: doc.filter((l) => !seed.includes(l)),
        onlyInSeed: seed.filter((l) => !doc.includes(l)),
      }).toEqual({ onlyInDoc: [], onlyInSeed: [] });
      expect(computed).toBe(onDisk); // same rows, different order or spacing
    });
  },
);
