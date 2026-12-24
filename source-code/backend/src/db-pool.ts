/**
 * How many database connections one process may hold (`DB_POOL_SIZE`).
 *
 * Used by the app (`app.module.ts`) and the migration CLI (`data-source.ts`). Without it,
 * TypeORM leaves pg-pool at its default of 10 per process. The Azure dev server allows 30
 * connections in all, shared by the backend, preview backends, migration runs and scripts, so
 * a few processes at 10 each ran it out ("too many connections", 53300).
 *
 * The scripts (seed, seed:demo, platform, admin:recover, …) each open a single `pg` Client:
 * one connection, no pool, so this setting doesn't apply to them.
 */
export const DEFAULT_DB_POOL_SIZE = 5;
export const MAX_DB_POOL_SIZE = 50;

/** `DB_POOL_SIZE`: unset or blank gives 5; otherwise a whole number from 1 to 50, or it throws. */
export function dbPoolSize(env: { DB_POOL_SIZE?: string | undefined }): number {
  const raw = (env.DB_POOL_SIZE ?? '').trim();
  if (raw === '') return DEFAULT_DB_POOL_SIZE;
  const n = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > MAX_DB_POOL_SIZE) {
    throw new Error(
      `DB_POOL_SIZE must be a whole number from 1 to ${MAX_DB_POOL_SIZE} (got "${raw}").`,
    );
  }
  return n;
}
