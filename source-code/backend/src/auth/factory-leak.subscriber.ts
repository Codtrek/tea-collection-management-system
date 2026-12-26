import { Injectable } from '@nestjs/common';
import {
  DataSource,
  type EntitySubscriberInterface,
  type LoadEvent,
} from 'typeorm';
import { currentFactoryScope } from './factory-scope';

/** The row's factory, for entities that carry one (`factoryId`, or `factory_id` on older ones). */
export function rowFactoryId(entity: unknown): number | undefined {
  if (!entity || typeof entity !== 'object') return undefined;
  const row = entity as { factoryId?: unknown; factory_id?: unknown };
  const f = row.factoryId ?? row.factory_id;
  return typeof f === 'number' && Number.isInteger(f) ? f : undefined;
}

/**
 * Multi-factory separation, step 0: **counts, never refuses**. While a factory or agent route is
 * being answered, every loaded row that carries a factory other than the caller's is counted in
 * the request's scope context; `FactoryScopeInterceptor` logs the count. Reads wrapped in
 * `allowCrossFactory()` aren't counted. Results are never changed.
 */
@Injectable()
export class FactoryLeakSubscriber implements EntitySubscriberInterface {
  constructor(dataSource: DataSource) {
    dataSource.subscribers.push(this);
  }

  afterLoad(entity: unknown, event?: LoadEvent<unknown>): void {
    const ctx = currentFactoryScope();
    if (!ctx || ctx.allowed > 0 || ctx.actorFactoryId === undefined) return;
    if (ctx.kind !== 'factory' && ctx.kind !== 'agent') return;
    const factoryId = rowFactoryId(entity);
    if (factoryId === undefined || factoryId === ctx.actorFactoryId) return;
    const name =
      event?.metadata?.name ??
      (entity as { constructor?: { name?: string } }).constructor?.name ??
      'row';
    ctx.crossFactoryReads.set(name, (ctx.crossFactoryReads.get(name) ?? 0) + 1);
  }
}
