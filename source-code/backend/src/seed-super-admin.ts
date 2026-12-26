import 'dotenv/config';
import * as bcrypt from 'bcrypt';
import { Client } from 'pg';
import { assertLocalDatabaseUrl } from './local-db-guard';

const BCRYPT_COST = 12;
const REQUIRED_KEYS = [
  'SUPER_ADMIN_EMAIL',
  'SUPER_ADMIN_PHONE',
  'SUPER_ADMIN_NAME',
  'SUPER_ADMIN_NIC',
  'SUPER_ADMIN_PASSWORD',
] as const;

type SuperAdminSeedConfig = {
  email: string;
  phone: string;
  name: string;
  nic: string;
  password: string;
};

function characterLength(value: string): number {
  return Array.from(value).length;
}

function readConfig(): SuperAdminSeedConfig {
  const missing = REQUIRED_KEYS.filter((key) => {
    const value = process.env[key];
    return value === undefined || value.trim() === '';
  });
  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variables: ${missing.join(', ')}`,
    );
  }

  const email = process.env.SUPER_ADMIN_EMAIL!.trim();
  const phone = process.env.SUPER_ADMIN_PHONE!.trim();
  const name = process.env.SUPER_ADMIN_NAME!.trim();
  const nic = process.env.SUPER_ADMIN_NIC!.trim();
  const password = process.env.SUPER_ADMIN_PASSWORD!;
  const invalid: string[] = [];

  if (characterLength(name) === 0 || characterLength(name) > 32) {
    invalid.push('SUPER_ADMIN_NAME must be 1–32 characters');
  }
  if (characterLength(nic) === 0 || characterLength(nic) > 12) {
    invalid.push('SUPER_ADMIN_NIC must be 1–12 characters');
  }
  if (characterLength(phone) === 0 || characterLength(phone) > 15) {
    invalid.push('SUPER_ADMIN_PHONE must be 1–15 characters');
  }
  if (
    characterLength(email) === 0 ||
    characterLength(email) > 120 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    invalid.push(
      'SUPER_ADMIN_EMAIL must be a valid email address up to 120 characters',
    );
  }
  if (password.length === 0 || Buffer.byteLength(password, 'utf8') > 72) {
    invalid.push(
      'SUPER_ADMIN_PASSWORD must be non-empty and at most 72 UTF-8 bytes',
    );
  }

  if (invalid.length > 0) {
    throw new Error(`Invalid Super Admin configuration: ${invalid.join('; ')}`);
  }

  return { email, phone, name, nic, password };
}

function assertIsolatedDatabaseUrl(
  url: string | undefined,
): asserts url is string {
  if (!url) {
    throw new Error(
      'SUPER_ADMIN_SEED_DATABASE_URL is required; set it explicitly to your isolated local snapshot. DATABASE_URL is not used.',
    );
  }
  assertLocalDatabaseUrl(url);

  const databaseName = decodeURIComponent(
    new URL(url).pathname.replace(/^\/+/, ''),
  );
  if (!databaseName || databaseName.toLowerCase() === 'harboost_dev') {
    throw new Error('Refusing to seed the shared harboost_dev database.');
  }
}

async function assertIsolatedTargetDatabase(
  client: Client,
  expectedDbName: string,
): Promise<void> {
  const result = await client.query<{ db_name: string }>(
    `SELECT current_database() AS db_name`,
  );
  const dbName = result.rows[0]?.db_name ?? '';

  if (!dbName || dbName.toLowerCase() === 'harboost_dev') {
    throw new Error(
      `Refusing to run: target database "${dbName}" is protected.`,
    );
  }

  if (dbName !== expectedDbName) {
    throw new Error(
      `Refusing to run: connected database "${dbName}" does not match expected snapshot database "${expectedDbName}".`,
    );
  }

  if (
    process.env.SEED_TARGET_DB &&
    dbName !== process.env.SEED_TARGET_DB.trim()
  ) {
    throw new Error(
      `Refusing to run: connected database "${dbName}" does not match SEED_TARGET_DB ("${process.env.SEED_TARGET_DB}").`,
    );
  }
}

async function seedSuperAdmin(): Promise<void> {
  const config = readConfig();
  const databaseUrl = process.env.SUPER_ADMIN_SEED_DATABASE_URL;
  assertIsolatedDatabaseUrl(databaseUrl);

  const expectedDbName = decodeURIComponent(
    new URL(databaseUrl).pathname.replace(/^\/+/, ''),
  );
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await assertIsolatedTargetDatabase(client, expectedDbName);
    await client.query('BEGIN');
    try {
      const existing = await client.query<{ id: number }>(
        `SELECT id
           FROM users
          WHERE lower(email) = lower($1) OR phone = $2
          LIMIT 1`,
        [config.email, config.phone],
      );
      if (existing.rowCount) {
        await client.query('ROLLBACK');
        console.log('Super Admin already exists — skipping seed');
        return;
      }

      const passwordHash = await bcrypt.hash(config.password, BCRYPT_COST);
      const inserted = await client.query<{ id: number }>(
        `INSERT INTO users (
           phone, name, password_hash, role, status, must_change_password,
           password_changed_at, temp_password_expires_at, temp_password_requested_at,
           token_version, failed_login_count, nic, email
         )
         VALUES ($1, $2, $3, 'SUPER_ADMIN', 'ACTIVE', true, NULL, NULL, NULL, 0, 0, $4, $5)
         RETURNING id`,
        [config.phone, config.name, passwordHash, config.nic, config.email],
      );
      const userId = inserted.rows[0].id;

      await client.query(
        `INSERT INTO admin_audit_logs
           (actor_user_id, action, target_type, target_id, metadata)
         VALUES ($1, 'SEED_SUPER_ADMIN', 'user', $2, $3::jsonb)`,
        [
          userId,
          String(userId),
          JSON.stringify({ role: 'SUPER_ADMIN', source: 'bootstrap-seed' }),
        ],
      );
      await client.query('COMMIT');
      console.log(`Super Admin created successfully in "${expectedDbName}".`);
    } catch (error) {
      await client.query('ROLLBACK');
      const pgError = error as { code?: string };
      if (pgError.code === '23505') {
        const duplicate = await client.query<{ id: number }>(
          `SELECT id
             FROM users
            WHERE lower(email) = lower($1) OR phone = $2
            LIMIT 1`,
          [config.email, config.phone],
        );
        if (duplicate.rowCount) {
          console.log('Super Admin already exists — skipping seed');
          return;
        }
      }
      throw error;
    }
  } finally {
    await client.end();
  }
}

seedSuperAdmin().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Unknown error';
  console.error(`Super Admin seed failed: ${message}`);
  process.exitCode = 1;
});
