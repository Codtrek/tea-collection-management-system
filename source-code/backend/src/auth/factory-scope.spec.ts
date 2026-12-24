import {
  Logger,
  type CallHandler,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { lastValueFrom, of, throwError } from 'rxjs';
import { delay, map } from 'rxjs/operators';
import type { LoadEvent } from 'typeorm';
import { DataSource } from 'typeorm';
import {
  SCOPE_META,
  allowCrossFactory,
  currentFactoryScope,
  factoryScopeStorage,
  type FactoryScopeContext,
  type ScopeDeclaration,
} from './factory-scope';
import { FactoryScopeInterceptor } from './factory-scope.interceptor';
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

describe('FactoryScopeInterceptor (log only)', () => {
  let warn: jest.SpyInstance<void, [message: unknown, ...rest: unknown[]]>;
  beforeEach(() => {
    warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
  });
  afterEach(() => warn.mockRestore());

  const interceptor = () => new FactoryScopeInterceptor(new Reflector());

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

  it('logs a route without @Scope once, and still answers', async () => {
    const i = interceptor();
    const next: CallHandler = { handle: () => of('x') };
    await lastValueFrom(i.intercept(ctxFor(undefined, undefined, '/a'), next));
    await lastValueFrom(i.intercept(ctxFor(undefined, undefined, '/a'), next));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain(
      'GET /a declares no @Scope',
    );
  });

  it('logs a factory route whose caller has no factory, and never refuses', async () => {
    const out = await lastValueFrom(
      interceptor().intercept(ctxFor({ kind: 'factory', area: 'money' }, {}), {
        handle: () => of('answer'),
      }),
    );
    expect(out).toBe('answer');
    expect(String(warn.mock.calls[0][0])).toContain('caller has no factory');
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
