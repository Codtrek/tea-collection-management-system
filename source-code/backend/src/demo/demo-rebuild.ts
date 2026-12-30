/**
 * npm run demo:rebuild — drop and re-create the local demo database `tea_demo`, then run the six
 * setup steps (migration:run → seed → seed:holidays → seed:demo → seed:demo:today →
 * seed:demo:settle). LOCAL ONLY.
 *
 * Use it before every practice run and before the real presentation: a demo that processed
 * settlements or payroll can't be reset (seed:demo:reset refuses on purpose), so it is rebuilt.
 *
 * It only ever touches the database named `tea_demo`, and takes no options. The server comes from
 * DEMO_DATABASE_URL (which must name tea_demo) or, if that isn't set, from DATABASE_URL with the
 * database name replaced by tea_demo. Before connecting it refuses: another database name
 * (tea_dev included), a host that isn't this machine, port 15432 (the tunnel to the hosted
 * database). After connecting, before dropping anything, the server itself must say it is on this
 * machine (local-db-guard.ts) — an ssh tunnel can make a remote database answer on 127.0.0.1.
 */
import 'dotenv/config';
import { spawnSync } from 'child_process';
import { join } from 'path';
import { Client } from 'pg';
import { assertLocalDatabaseUrl, assertLocalServer } from '../local-db-guard';
import { readDevPassword } from './dev-password';

export const DEMO_DB = 'tea_demo';
/** The ssh tunnel to the hosted (Azure) database. */
export const TUNNEL_PORT = '15432';
export const STEPS = [
  'migration:run',
  'seed',
  'seed:holidays',
  'seed:demo',
  'seed:demo:today',
  // August–October processed, with their owners' bank files; November left to do live
  'seed:demo:settle',
] as const;

export interface DemoTarget {
  /** the tea_demo database */
  url: string;
  /** the same server's `postgres` database, to drop and create tea_demo from */
  maintenance: string;
}

const refuse = (why: string) =>
  new Error(
    `Refusing to rebuild: ${why} demo:rebuild only rebuilds the local database ${DEMO_DB}.`,
  );

/** Works out the tea_demo URL, or refuses. Never connects. */
export function demoTarget(
  env: Record<string, string | undefined>,
  argv: string[],
): DemoTarget {
  if (argv.length > 0) {
    throw refuse(`it takes no options (got "${argv.join(' ')}").`);
  }
  const fromDemo = env.DEMO_DATABASE_URL;
  const source = fromDemo || env.DATABASE_URL;
  if (!source)
    throw refuse('neither DEMO_DATABASE_URL nor DATABASE_URL is set.');
  let u: URL;
  try {
    u = new URL(source);
  } catch {
    throw refuse('the database URL is not a valid URL.');
  }
  const name = decodeURIComponent(u.pathname.replace(/^\//, ''));
  if (fromDemo) {
    if (name !== DEMO_DB)
      throw refuse(
        `DEMO_DATABASE_URL names the database "${name || '(none)'}".`,
      );
  } else {
    u.pathname = `/${DEMO_DB}`;
  }
  // pg also reads the database name from the query string: no other name may sneak in that way
  for (const p of ['database', 'dbname']) {
    const other = u.searchParams.getAll(p).find((v) => v !== DEMO_DB);
    if (other !== undefined)
      throw refuse(`the URL's ${p} parameter names "${other}".`);
  }
  // with no host at all, pg falls back to PGHOST, which could be anywhere
  if (!u.hostname && u.searchParams.getAll('host').length === 0) {
    throw refuse('the URL names no host (use localhost).');
  }
  try {
    assertLocalDatabaseUrl(u.toString());
  } catch (e) {
    throw refuse(`${(e as Error).message.replace(/^Refusing to run: /, '')}`);
  }
  const ports = [u.port, ...u.searchParams.getAll('port')];
  if (!u.port && u.searchParams.getAll('port').length === 0)
    ports.push(env.PGPORT ?? '');
  if (ports.includes(TUNNEL_PORT)) {
    throw refuse(`port ${TUNNEL_PORT} is the tunnel to the hosted database.`);
  }
  const maintenance = new URL(u.toString());
  maintenance.pathname = '/postgres';
  return { url: u.toString(), maintenance: maintenance.toString() };
}

/** Runs the steps in order and stops at the first that fails, naming it. */
export function runSteps(
  steps: readonly string[],
  run: (step: string) => number,
  log: (line: string) => void = console.log,
): void {
  for (const [i, step] of steps.entries()) {
    log(`\n[${i + 1}/${steps.length}] npm run ${step}`);
    const code = run(step);
    if (code !== 0) {
      throw new Error(
        `Step "npm run ${step}" failed (exit code ${code}); the steps after it did not run. ` +
          `Fix the problem above, then run npm run demo:rebuild again — it starts again from an empty ${DEMO_DB}.`,
      );
    }
  }
}

export interface Queryable {
  query(sql: string): Promise<{ rows: Record<string, unknown>[] }>;
  end(): Promise<void>;
}

/** Drops and re-creates tea_demo on a server that has said it is on this machine. */
export async function recreate(db: Queryable): Promise<void> {
  try {
    await assertLocalServer(
      db as unknown as Parameters<typeof assertLocalServer>[0],
    );
    await db.query(`DROP DATABASE IF EXISTS ${DEMO_DB} WITH (FORCE)`);
    await db.query(`CREATE DATABASE ${DEMO_DB}`);
  } finally {
    await db.end();
  }
}

/** One step as a child process, its output printed with the seed password hidden. */
function npmStep(target: DemoTarget, secret: string) {
  const cwd = join(__dirname, '..', '..');
  return (step: string): number => {
    const r = spawnSync('npm', ['run', '--silent', step], {
      cwd,
      encoding: 'utf8',
      env: {
        ...process.env,
        DATABASE_URL: target.url,
        DATABASE_URL_DIRECT: target.url,
        TS_NODE_TRANSPILE_ONLY: 'true',
      },
      maxBuffer: 64 * 1024 * 1024,
    });
    const hide = (s: string | null) =>
      (s ?? '')
        .split(secret)
        .join('********')
        .split(target.url)
        .join('<tea_demo>');
    process.stdout.write(hide(r.stdout));
    process.stderr.write(hide(r.stderr));
    return r.status ?? 1;
  };
}

async function main(): Promise<void> {
  const target = demoTarget(process.env, process.argv.slice(2));
  console.log(
    `Rebuilding the local demo database ${DEMO_DB} (drop, create, ${STEPS.length} steps).`,
  );
  const db = new Client({ connectionString: target.maintenance });
  await db.connect();
  await recreate(db);
  runSteps(STEPS, npmStep(target, readDevPassword()));
  console.log(
    `\n${DEMO_DB} is ready. Start the backend and portal on it (backend README, "Demo"), and rebuild it again before the next run.`,
  );
}

if (require.main === module) {
  main().catch((e: Error) => {
    console.error(`\n${e.message}`);
    process.exit(1);
  });
}
