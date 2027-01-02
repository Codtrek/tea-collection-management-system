import {
  Logger,
  type CallHandler,
  type ExecutionContext,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { lastValueFrom, of, throwError } from 'rxjs';
import { delay, map } from 'rxjs/operators';
import type { LoadEvent } from 'typeorm';
import { DataSource } from 'typeorm';
import {
  SCOPE_ENFORCED,
  SCOPE_META,
  allowCrossFactory,
  currentFactoryScope,
  factoryScopeStorage,
  type FactoryScopeContext,
  type ScopeDeclaration,
} from './factory-scope';
import {
  FactoryScopeInterceptor,
  NO_FACTORY_MESSAGE,
  UNDECLARED_ROUTE_MESSAGE,
} from './factory-scope.interceptor';
import { FactoryLeakSubscriber, rowFactoryId } from './factory-leak.subscriber';

function ctxFor(
  decl: ScopeDeclaration | undefined,
  user: { factoryId?: unknown } | undefined,
  path = '/routes/:id',
): ExecutionContext {
  const handler = () => undefined;
  if (decl) Reflect.defineMetadata(SCOPE_META, decl, handler);
  class Ctl {}
  return {
    getType: () => 'http',
    getHandler: () => handler,
    getClass: () => Ctl,
    switchToHttp: () => ({
      getRequest: () => ({
        method: 'GET',
        url: '/x?y=1',
        route: { path },
        user,
      }),
    }),
  } as unknown as ExecutionContext;
}

function baseCtx(
  patch: Partial<FactoryScopeContext> = {},
): FactoryScopeContext {
  return {
    route: 'GET /routes/:id',
    kind: 'factory',
    area: 'routes',
    actorFactoryId: 1,
    crossFactoryReads: new Map(),
    allowed: 0,
    ...patch,
  };
}

describe('FactoryScopeInterceptor', () => {
  let warn: jest.SpyInstance<void, [message: unknown, ...rest: unknown[]]>;
  beforeEach(() => {
    warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
  });
  afterEach(() => warn.mockRestore());

  const config = (log?: string) =>
    ({ get: () => log }) as unknown as ConfigService;
  const interceptor = (log?: string) =>
    new FactoryScopeInterceptor(new Reflector(), config(log));

  /** Every log line: method, route template, then fixed words, entity names and counts. */
  const SAFE_LINE =
    /^(GET|POST|PUT|PATCH|DELETE|\?) (\/[A-Za-z0-9/:_-]*|\(unmatched route\)) (declares no @Scope\.|is a (factory|agent) route, but the caller has no factory\.|\([a-z-]+\) read rows of another factory: [A-Za-z]+ x\d+(, [A-Za-z]+ x\d+)*\.)$/;

  it('FACTORY_SCOPE_LOG=off: nothing logged, answer unchanged, context kept for new records', async () => {
    let seen: FactoryScopeContext | undefined;
    const out = await lastValueFrom(
      interceptor(' OFF ').intercept(
        ctxFor({ kind: 'factory', area: 'routes' }, { factoryId: 1 }),
        {
          handle: () => {
            seen = currentFactoryScope();
            seen?.crossFactoryReads.set('RouteEntity', 1);
            return of('answer');
          },
        },
      ),
    );
    expect(out).toBe('answer');
    expect(seen).toMatchObject({ kind: 'factory', area: 'routes' });
    expect(warn).not.toHaveBeenCalled();
  });

  it('logs "caller has no factory" at most once a minute per route', async () => {
    const i = interceptor();
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const run = () =>
      lastValueFrom(
        i.intercept(
          ctxFor({ kind: 'factory', area: 'files' }, {}, '/uploads'),
          {
            handle: () => of(1),
          },
        ),
      );
    for (let n = 0; n < 50; n++) await run();
    expect(warn).toHaveBeenCalledTimes(1);
    now.mockReturnValue(1_000_000 + 60_000);
    await run();
    expect(warn).toHaveBeenCalledTimes(2);
    now.mockRestore();
  });

  it('logs the route template only, never the URL, ids or names', async () => {
    const i = interceptor();
    const unmatched = {
      getType: () => 'http',
      getHandler: () => () => undefined,
      getClass: () => class {},
      switchToHttp: () => ({
        getRequest: () => ({
          method: 'GET',
          url: '/estates/EST-0042?owner=Perera',
          user: { factoryId: 3 },
        }),
      }),
    } as unknown as ExecutionContext;
    const refused = (p: Promise<unknown>) => p.catch(() => 'refused');
    await refused(
      lastValueFrom(i.intercept(unmatched, { handle: () => of(1) })),
    );
    await refused(
      lastValueFrom(
        i.intercept(ctxFor({ kind: 'agent', area: 'dispatch' }, {}), {
          handle: () => of(1),
        }),
      ),
    );
    await lastValueFrom(
      i.intercept(
        ctxFor({ kind: 'factory', area: 'routes' }, { factoryId: 1 }, '/x/:id'),
        {
          handle: () =>
            of(1).pipe(
              map(() => {
                currentFactoryScope()!.crossFactoryReads.set('RouteEntity', 3);
                return 1;
              }),
            ),
        },
      ),
    );
    const lines = warn.mock.calls.map((c) => String(c[0]));
    expect(lines).toHaveLength(3);
    for (const line of lines) expect(line).toMatch(SAFE_LINE);
    expect(lines.join(' ')).not.toMatch(/EST-0042|Perera|owner=|\b3\b/);
  });

  it("gives the handler the caller's factory and route, and returns its answer unchanged", async () => {
    let seen: FactoryScopeContext | undefined;
    const next: CallHandler = {
      handle: () =>
        of(1).pipe(
          delay(1),
          map(() => {
            seen = currentFactoryScope();
            return { ok: true };
          }),
        ),
    };
    const out = await lastValueFrom(
      interceptor().intercept(
        ctxFor({ kind: 'factory', area: 'routes' }, { factoryId: 4 }),
        next,
      ),
    );
    expect(out).toEqual({ ok: true });
    expect(seen).toMatchObject({
      route: 'GET /routes/:id',
      kind: 'factory',
      area: 'routes',
      actorFactoryId: 4,
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it('refuses a route without @Scope (403, the handler never runs) and logs it once', async () => {
    const i = interceptor();
    const handle = jest.fn(() => of('x'));
    for (let n = 0; n < 2; n++) {
      await expect(
        lastValueFrom(
          i.intercept(ctxFor(undefined, undefined, '/a'), { handle }),
        ),
      ).rejects.toMatchObject({
        status: 403,
        message: UNDECLARED_ROUTE_MESSAGE,
      });
    }
    expect(handle).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain(
      'GET /a declares no @Scope',
    );
  });

  it('refuses a route without @Scope even with FACTORY_SCOPE_LOG=off (nothing logged)', async () => {
    await expect(
      lastValueFrom(
        interceptor('off').intercept(ctxFor(undefined, { factoryId: 1 }), {
          handle: () => of('x'),
        }),
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(warn).not.toHaveBeenCalled();
  });

  it.each(['factory', 'agent'] as const)(
    'refuses a %s route in a separated area whose caller has no factory, with a clear message',
    async (kind) => {
      const handle = jest.fn(() => of('answer'));
      await expect(
        lastValueFrom(
          interceptor().intercept(
            ctxFor({ kind, area: kind === 'agent' ? 'dispatch' : 'money' }, {}),
            { handle },
          ),
        ),
      ).rejects.toMatchObject({ status: 403, message: NO_FACTORY_MESSAGE });
      expect(handle).not.toHaveBeenCalled();
      expect(String(warn.mock.calls[0][0])).toContain('caller has no factory');
    },
  );

  it('refuses a caller with no user at all on a factory route (no factory), and one whose factory id is not a whole number', async () => {
    for (const user of [undefined, { factoryId: '2' }, { factoryId: 1.5 }]) {
      await expect(
        lastValueFrom(
          interceptor().intercept(
            ctxFor({ kind: 'factory', area: 'people' }, user),
            { handle: () => of(1) },
          ),
        ),
      ).rejects.toMatchObject({ status: 403 });
    }
  });

  it('still answers a factory route in an area not yet separated (files, F2b), and logs it', async () => {
    const out = await lastValueFrom(
      interceptor().intercept(
        ctxFor({ kind: 'factory', area: 'files' }, {}, '/uploads'),
        { handle: () => of('answer') },
      ),
    );
    expect(out).toBe('answer');
    expect(String(warn.mock.calls[0][0])).toContain('caller has no factory');
  });

  it.each(['owner', 'platform', 'public', 'self'] as const)(
    'never refuses a %s route for a caller without a factory (estate app, platform admins, sign-in)',
    async (kind) => {
      const out = await lastValueFrom(
        interceptor().intercept(ctxFor({ kind }, { userId: 9 } as never), {
          handle: () => of('answer'),
        }),
      );
      expect(out).toBe('answer');
      expect(warn).not.toHaveBeenCalled();
    },
  );

  it('answers a factory route whose caller has a factory', async () => {
    for (const area of SCOPE_ENFORCED) {
      await expect(
        lastValueFrom(
          interceptor().intercept(
            ctxFor({ kind: 'factory', area }, { factoryId: 2 }),
            { handle: () => of('answer') },
          ),
        ),
      ).resolves.toBe('answer');
    }
  });

  it('ignores a factory id that is not a whole number (never trusted from the request)', async () => {
    let seen: FactoryScopeContext | undefined;
    await lastValueFrom(
      interceptor().intercept(ctxFor({ kind: 'public' }, { factoryId: '2' }), {
        handle: () => {
          seen = currentFactoryScope();
          return of(1);
        },
      }),
    );
    expect(seen?.actorFactoryId).toBeUndefined();
  });

  it('reports cross-factory reads after the answer, at most once a minute per route', async () => {
    const i = interceptor();
    const run = () =>
      lastValueFrom(
        i.intercept(
          ctxFor({ kind: 'factory', area: 'routes' }, { factoryId: 1 }),
          {
            handle: () =>
              of(1).pipe(
                map(() => {
                  const c = currentFactoryScope()!;
                  c.crossFactoryReads.set('Route', 2);
                  return 'ok';
                }),
              ),
          },
        ),
      );
    await run();
    await run();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toBe(
      'GET /routes/:id (routes) read rows of another factory: Route x2.',
    );
  });

  it('passes errors through unchanged', async () => {
    const err = new Error('nope');
    await expect(
      lastValueFrom(
        interceptor().intercept(ctxFor({ kind: 'self' }, undefined), {
          handle: () => throwError(() => err),
        }),
      ),
    ).rejects.toBe(err);
  });

  it('leaves non-HTTP contexts alone', async () => {
    const ctx = { getType: () => 'rpc' } as unknown as ExecutionContext;
    await expect(
      lastValueFrom(interceptor().intercept(ctx, { handle: () => of(7) })),
    ).resolves.toBe(7);
  });
});

describe('FactoryLeakSubscriber (counts, never refuses)', () => {
  const ds = { subscribers: [] as unknown[] } as unknown as DataSource;
  const sub = new FactoryLeakSubscriber(ds);
  const ev = (name: string) =>
    ({ metadata: { name } }) as unknown as LoadEvent<unknown>;

  it('registers itself with the data source', () => {
    expect(ds.subscribers).toContain(sub);
  });

  it("counts another factory's rows on a factory route", () => {
    const c = baseCtx();
    factoryScopeStorage.run(c, () => {
      sub.afterLoad({ id: 1, factoryId: 1 }, ev('Route'));
      sub.afterLoad({ id: 2, factoryId: 2 }, ev('Route'));
      sub.afterLoad({ id: 3, factory_id: 2 }, ev('FactoryEmployee'));
      sub.afterLoad({ id: 4 }, ev('Estate'));
    });
    expect([...c.crossFactoryReads]).toEqual([
      ['Route', 1],
      ['FactoryEmployee', 1],
    ]);
  });

  it('does not count inside allowCrossFactory, and the result is unchanged', async () => {
    const c = baseCtx();
    const out = await factoryScopeStorage.run(c, () =>
      allowCrossFactory(() => {
        sub.afterLoad({ id: 2, factoryId: 2 }, ev('Route'));
        return Promise.resolve('same');
      }),
    );
    expect(out).toBe('same');
    expect(c.crossFactoryReads.size).toBe(0);
    expect(c.allowed).toBe(0);
  });

  it('does not count on owner/platform routes, or outside a request', () => {
    const c = baseCtx({ kind: 'owner' });
    factoryScopeStorage.run(c, () =>
      sub.afterLoad({ id: 2, factoryId: 2 }, ev('Route')),
    );
    expect(c.crossFactoryReads.size).toBe(0);
    expect(() =>
      sub.afterLoad({ id: 2, factoryId: 2 }, ev('Route')),
    ).not.toThrow();
  });

  it('allowCrossFactory works outside a request too', async () => {
    await expect(allowCrossFactory(() => Promise.resolve(5))).resolves.toBe(5);
  });

  it('rowFactoryId reads factoryId or factory_id, whole numbers only', () => {
    expect(rowFactoryId({ factoryId: 3 })).toBe(3);
    expect(rowFactoryId({ factory_id: 4 })).toBe(4);
    expect(rowFactoryId({ factoryId: null })).toBeUndefined();
    expect(rowFactoryId({ factoryId: '3' })).toBeUndefined();
    expect(rowFactoryId(null)).toBeUndefined();
  });
});
