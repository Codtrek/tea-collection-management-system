import { SetMetadata } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Who a route serves, and so whose data it may touch (multi-factory separation).
 *
 * - `factory`: factory staff in the portal. Data is the caller's factory only (`factoryOf()`).
 * - `agent`: a collection agent in the app. Data is the agent's factory only.
 * - `owner`: an estate owner or manager in the app. Data is the estates they own or manage.
 * - `platform`: platform admins. The factory registry and platform admins, never factory records.
 * - `public`: before sign-in (sign-in, registration, password reset).
 * - `self`: the caller's own session or account only.
 */
export type ScopeKind =
  | 'factory'
  | 'agent'
  | 'owner'
  | 'platform'
  | 'public'
  | 'self';

/**
 * The area a factory or agent route belongs to. Separation is switched on one area at a time
 * (`SCOPE_ENFORCED`); the cross-factory sweep test covers exactly the switched-on areas.
 */
export type ScopeArea =
  | 'routes'
  | 'memberships'
  | 'estates-core'
  | 'collections'
  | 'files'
  | 'dispatch'
  | 'money'
  | 'bank-files'
  | 'people'
  | 'fertilizer'
  | 'holidays'
  | 'insight'
  | 'settings';

export interface ScopeDeclaration {
  kind: ScopeKind;
  area?: ScopeArea;
}

export const SCOPE_META = 'factory-scope:declaration';

/**
 * Declares who a route serves. Every route has one (class or method; the method wins), which
 * `factory-scope.coverage.spec.ts` checks. `factory` and `agent` routes name their area.
 */
export const Scope = (kind: ScopeKind, area?: ScopeArea) =>
  SetMetadata(SCOPE_META, { kind, area } satisfies ScopeDeclaration);

/**
 * Areas whose routes already refuse another factory's records: their services check the
 * caller's factory, and the cross-factory sweep test proves it. An area joins this list in the
 * PR that separates it.
 */
export const SCOPE_ENFORCED: ReadonlySet<ScopeArea> = new Set<ScopeArea>([
  'routes',
  'memberships',
  'estates-core',
  'collections',
  'dispatch',
  'money',
  'people',
  'fertilizer',
  'holidays',
  'insight',
  'settings',
  'bank-files',
]);

/** What the scope interceptor knows about the current request. */
export interface FactoryScopeContext {
  /** `GET /routes/:id`: the method and the route's path template. */
  route: string;
  kind: ScopeKind | undefined;
  area: ScopeArea | undefined;
  /** The caller's factory, from the database (`factoryOf()`), never from the request. */
  actorFactoryId: number | undefined;
  /** Rows of another factory read during this request, by entity name (logged, never refused). */
  crossFactoryReads: Map<string, number>;
  /** Depth of `allowCrossFactory()` calls: reads inside one are expected and not counted. */
  allowed: number;
}

export const factoryScopeStorage = new AsyncLocalStorage<FactoryScopeContext>();

/** The current request's scope context, if the request went through the scope interceptor. */
export function currentFactoryScope(): FactoryScopeContext | undefined {
  return factoryScopeStorage.getStore();
}

/**
 * Runs `fn` as a read that may legitimately see other factories' rows (for example, checking
 * that an estate isn't already approved by another factory). Such reads aren't logged as
 * cross-factory. It changes no result.
 */
export async function allowCrossFactory<T>(fn: () => Promise<T>): Promise<T> {
  const ctx = currentFactoryScope();
  if (!ctx) return fn();
  ctx.allowed += 1;
  try {
    return await fn();
  } finally {
    ctx.allowed -= 1;
  }
}
