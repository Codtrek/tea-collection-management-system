/**
 * `npm run seed:today-pings` — local development only. Refreshes the seed's two "on shift"
 * agents for TODAY: their shift row and three demo GPS pings (4 and 12 minutes old at the end),
 * so the dispatch map has positions to show. The map uses only fixes from the selected date, and
 * the mobile app doesn't send pings yet, so without this every agent is "No location today".
 *
 * Same data as the full seed (seed.ts, "Live-ish state for today"), without re-running it.
 * Refuses any database that isn't on this machine (local-db-guard).
 */
import 'dotenv/config';
import { Client } from 'pg';
import { localDate } from '../dispatch/dispatch-map';
import { assertLocalDatabaseUrl, assertLocalServer } from '../local-db-guard';

const ON_SHIFT: [string, number, [number, number]][] = [
  ['R. Senanayake', 4, [6.972, 80.758]], // last seen 4 min ago → fresh
  ['W. Gunaratne', 12, [7.02, 80.82]], // last seen 12 min ago → faded
];

async function main(): Promise<void> {
  assertLocalDatabaseUrl(process.env.DATABASE_URL);
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    await assertLocalServer(db);
    const now = new Date();
    const today = localDate(now);
    for (const [name, lastSeenMin, [lat, lng]] of ON_SHIFT) {
      const { rows } = await db.query<{ id: number }>(
        `SELECT ca.id FROM collection_agents ca
           JOIN factory_employees fe ON fe.id = ca.employee_id
          WHERE fe.name = $1`,
        [name],
      );
      const agentId = rows[0]?.id;
      if (agentId === undefined) {
        console.warn(
          `Skipped ${name}: not in this database (run npm run seed first).`,
        );
        continue;
      }
      await db.query('BEGIN');
      await db.query(
        `INSERT INTO agent_day_status (agent_id, factory_id, day, status, shift_started_at)
         VALUES ($1, (SELECT factory_id FROM collection_agents WHERE id = $1), $2, 'AVAILABLE', $3)
         ON CONFLICT (agent_id, day) DO UPDATE SET
           status = 'AVAILABLE', shift_started_at = EXCLUDED.shift_started_at, shift_ended_at = NULL`,
        [agentId, today, new Date(now.getTime() - 95 * 60_000)],
      );
      await db.query(
        `DELETE FROM agent_location_pings WHERE agent_id = $1 AND recorded_at > NOW() - INTERVAL '1 day'`,
        [agentId],
      );
      for (const minsAgo of [lastSeenMin + 60, lastSeenMin + 30, lastSeenMin]) {
        await db.query(
          `INSERT INTO agent_location_pings (agent_id, recorded_at, received_at, lat, lng, accuracy_m, source)
           VALUES ($1, $2, $2, $3, $4, 12, 'ping')`,
          [
            agentId,
            new Date(now.getTime() - minsAgo * 60_000),
            lat + (minsAgo - lastSeenMin) * 0.00004,
            lng - (minsAgo - lastSeenMin) * 0.00003,
          ],
        );
      }
      await db.query('COMMIT');
      console.log(`${name}: on shift today, last ping ${lastSeenMin} min ago`);
    }
  } catch (err) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    await db.end();
  }
}

void main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
