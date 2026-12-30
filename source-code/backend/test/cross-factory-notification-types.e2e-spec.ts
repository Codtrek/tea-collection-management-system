/**
 * Every notification type the code can write is allowed by the database, after all migrations.
 *
 * Migrations rewrite `notifications_type_check` whole. A later one that starts from an old list
 * silently drops the types another feature added (it happened between the plucking and bank file
 * migrations). The file name puts it in the cross-factory CI job, which runs every migration on a
 * fresh database first.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { getMetadataArgsStorage } from 'typeorm';
import { NotificationEntity } from '../src/dispatch/notification.entity';
import { PORTAL_INBOX_TYPES } from '../src/inbox/inbox-types';
import {
  assertLocalDatabaseUrl,
  assertLocalServer,
} from '../src/local-db-guard';

/** The quoted words of a CHECK body or a type union. */
const quoted = (text: string) =>
  [...text.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);

describe('notification types (real database)', () => {
  let db: Client;
  let allowed: string[];

  beforeAll(async () => {
    assertLocalDatabaseUrl(process.env.DATABASE_URL);
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    await assertLocalServer(db);
    const r = await db.query<{ def: string }>(
      `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
        WHERE conname = 'notifications_type_check'
          AND conrelid = 'notifications'::regclass`,
    );
    expect(r.rows).toHaveLength(1);
    allowed = quoted(r.rows[0].def);
  });

  afterAll(async () => {
    await db?.end();
  });

  it("the database allows exactly the entity's list", () => {
    const check = getMetadataArgsStorage().checks.find(
      (c) =>
        c.target === NotificationEntity &&
        c.name === 'notifications_type_check',
    );
    expect(check).toBeDefined();
    expect([...allowed].sort()).toEqual(
      quoted(String(check?.expression)).sort(),
    );
  });

  it('every type in the code is allowed: the type unions and the portal inbox', () => {
    const src = readFileSync(
      join(__dirname, '../src/dispatch/notification.entity.ts'),
      'utf8',
    );
    const unions = [
      ...src.matchAll(/export type \w*NotificationType =([^;]*);/g),
    ].flatMap((m) => quoted(m[1]));
    expect(unions.length).toBeGreaterThan(10);
    const missing = [...unions, ...PORTAL_INBOX_TYPES].filter(
      (t) => !allowed.includes(t),
    );
    expect(missing).toEqual([]);
  });
});
