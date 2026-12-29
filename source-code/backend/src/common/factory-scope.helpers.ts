import { Logger, NotFoundException } from '@nestjs/common';
import type {
  DataSource,
  EntityManager,
  EntityTarget,
  FindOptionsWhere,
  ObjectLiteral,
  Repository,
} from 'typeorm';

/**
 * Shared helpers for multi-factory separation. Every factory-owned read or write goes through
 * these, so a new query can't forget the caller's factory. The factory always comes from the
 * server (`actorFactoryId()`, `factoryOf()`), never from the request.
 */

type FactoryOwned = ObjectLiteral & {
  id: unknown;
  factoryId?: number | null;
};

/** `where` limited to one factory; an array of alternatives is limited in each one. */
export function scopedWhere<T extends FactoryOwned>(
  factoryId: number,
  where: FindOptionsWhere<T> | FindOptionsWhere<T>[] = {},
): FindOptionsWhere<T> | FindOptionsWhere<T>[] {
  const limit = (w: FindOptionsWhere<T>) =>
    ({ ...w, factoryId }) as FindOptionsWhere<T>;
  return Array.isArray(where) ? where.map(limit) : limit(where);
}

/**
 * The row with this id **in this factory**, or 404. Another factory's row gets the same answer
 * as a missing one, so its existence isn't revealed.
 */
export async function loadOwned<T extends FactoryOwned>(
  repo: Repository<T>,
  id: T['id'],
  factoryId: number,
  notFound = 'Not found.',
): Promise<T> {
  const row = await repo.findOne({
    where: { id, factoryId } as FindOptionsWhere<T>,
  });
  if (!row) throw new NotFoundException(notFound);
  return row;
}

/**
 * `loadOwned` for a money or state change: the factory check and the row lock are one
 * `SELECT … FOR UPDATE`, inside the caller's transaction.
 */
export async function loadOwnedForUpdate<T extends FactoryOwned>(
  manager: EntityManager,
  entity: EntityTarget<T>,
  id: T['id'],
  factoryId: number,
  notFound = 'Not found.',
): Promise<T> {
  const row = await manager.getRepository(entity).findOne({
    where: { id, factoryId } as FindOptionsWhere<T>,
    lock: { mode: 'pessimistic_write' },
  });
  if (!row) throw new NotFoundException(notFound);
  return row;
}

export interface PerFactoryResult<R> {
  factoryId: number;
  ok: boolean;
  result?: R;
  error?: string;
}

/**
 * Runs a scheduled job once per factory, each in its own transaction. One factory's failure is
 * logged with its id and doesn't stop the others.
 */
export async function runPerFactory<R>(
  jobName: string,
  dataSource: DataSource,
  fn: (manager: EntityManager, factoryId: number) => Promise<R>,
  logger: Pick<Logger, 'warn'> = new Logger(jobName),
): Promise<PerFactoryResult<R>[]> {
  const factories = await dataSource.query<{ id: number }[]>(
    'SELECT id FROM factories ORDER BY id',
  );
  const out: PerFactoryResult<R>[] = [];
  for (const { id } of factories) {
    try {
      const result = await dataSource.transaction((m) => fn(m, id));
      out.push({ factoryId: id, ok: true, result });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.warn(`${jobName} failed for factory #${id}: ${message}`);
      out.push({ factoryId: id, ok: false, error: message });
    }
  }
  return out;
}

/** Redis prefix for values that differ per factory (settings, prices, permissions, dashboard). */
export const FACTORY_CACHE_PREFIX = 'f:';

/** `f:<factoryId>:<parts…>`: every cached per-factory value carries its factory in the key. */
export function factoryCacheKey(
  factoryId: number,
  ...parts: Array<string | number>
): string {
  if (!Number.isInteger(factoryId) || factoryId <= 0) {
    throw new Error('A per-factory cache key needs a factory id.');
  }
  if (parts.length === 0) {
    throw new Error('A per-factory cache key needs a name.');
  }
  return `${FACTORY_CACHE_PREFIX}${factoryId}:${parts.join(':')}`;
}
