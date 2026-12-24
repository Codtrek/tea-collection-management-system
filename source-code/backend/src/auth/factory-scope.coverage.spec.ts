import { RequestMethod } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { readdirSync } from 'fs';
import { join } from 'path';
import {
  LOOKUPS,
  PARAM_RULES,
  paramsOf,
  ruleFor,
} from '../../test/cross-factory.fixtures';
import { AdminJwtGuard } from '../admin-auth/admin-jwt.guard';
import { AgentJwtGuard } from './agent-jwt.guard';
import {
  SCOPE_ENFORCED,
  SCOPE_META,
  type ScopeArea,
  type ScopeDeclaration,
} from './factory-scope';
import { JwtAuthGuard } from './jwt-auth.guard';
import { PlatformJwtGuard } from './platform-jwt.guard';

/**
 * Multi-factory separation: every route says whom it serves (`@Scope`), so a new endpoint can't
 * ship without someone deciding whose data it may touch. Factory and agent routes also name
 * their area, and every `:param` they take has a cross-factory sweep fixture.
 */
type Ctor = { prototype: Record<string, unknown>; name: string };

interface RouteInfo {
  where: string;
  route: string;
  path: string;
  decl: ScopeDeclaration | undefined;
  guards: unknown[];
}

function loadRoutes(): RouteInfo[] {
  const root = join(__dirname, '..');
  const files = (readdirSync(root, { recursive: true }) as string[]).filter(
    (f) => f.endsWith('.controller.ts'),
  );
  return files.flatMap((file) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require(join(root, file)) as Record<string, unknown>;
    return Object.values(mod)
      .filter((v): v is Ctor => typeof v === 'function')
      .filter((ctor) => Reflect.getMetadata(PATH_METADATA, ctor) !== undefined)
      .flatMap((ctor) => {
        const base = String(Reflect.getMetadata(PATH_METADATA, ctor));
        return Object.getOwnPropertyNames(ctor.prototype)
          .filter((name) => name !== 'constructor')
          .map((name) => ({ name, handler: ctor.prototype[name] as object }))
          .filter(
            ({ handler }) =>
              Reflect.getMetadata(PATH_METADATA, handler) !== undefined,
          )
          .map(({ name, handler }) => {
            const sub = String(Reflect.getMetadata(PATH_METADATA, handler));
            const path =
              `/${[base, sub].filter((p) => p && p !== '/').join('/')}`
                .replace(/\/+/g, '/')
                .replace(/(.)\/$/, '$1');
            const method =
              RequestMethod[
                Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod
              ];
            return {
              where: `${file} ${ctor.name}.${name}`,
              route: `${method} ${path}`,
              path,
              decl:
                (Reflect.getMetadata(SCOPE_META, handler) as
                  | ScopeDeclaration
                  | undefined) ??
                (Reflect.getMetadata(SCOPE_META, ctor) as
                  | ScopeDeclaration
                  | undefined),
              guards: [
                ...((Reflect.getMetadata(GUARDS_METADATA, ctor) as unknown[]) ??
                  []),
                ...((Reflect.getMetadata(GUARDS_METADATA, handler) as
                  | unknown[]
                  | undefined) ?? []),
              ],
            };
          });
      });
  });
}

const routes = loadRoutes();
const scoped = (r: RouteInfo) =>
  r.decl?.kind === 'factory' || r.decl?.kind === 'agent';

describe('@Scope coverage (multi-factory)', () => {
  it('finds the routes (sanity)', () => {
    expect(routes.length).toBeGreaterThan(250);
  });

  it('every route declares @Scope', () => {
    expect(routes.filter((r) => !r.decl).map((r) => r.where)).toEqual([]);
  });

  it('factory and agent routes name their area; other kinds name none', () => {
    const bad = routes.filter((r) => scoped(r) !== Boolean(r.decl?.area));
    expect(bad.map((r) => `${r.route} ${JSON.stringify(r.decl)}`)).toEqual([]);
  });

  it("the scope matches the route's guard", () => {
    const allowed = new Map<unknown, string[]>([
      [JwtAuthGuard, ['factory', 'self']],
      [AgentJwtGuard, ['agent', 'self']],
      [AdminJwtGuard, ['platform', 'self']],
      [PlatformJwtGuard, ['platform', 'self']],
    ]);
    const bad = routes.flatMap((r) =>
      r.guards
        .filter((g) => allowed.has(g))
        .filter((g) => !allowed.get(g)!.includes(r.decl?.kind ?? ''))
        .map(
          (g) =>
            `${r.route}: ${r.decl?.kind} behind ${(g as { name: string }).name}`,
        ),
    );
    expect(bad).toEqual([]);
  });

  it('every param of a factory or agent route has a sweep fixture', () => {
    const missing = routes.filter(scoped).flatMap((r) =>
      paramsOf(r.path)
        .filter((p) => !ruleFor(r.path, p))
        .map((p) => `${r.route} :${p}`),
    );
    expect(missing).toEqual([]);
  });

  it('every fixture rule is used by some route', () => {
    const unused = PARAM_RULES.filter(
      (rule) =>
        !routes.some(
          (r) =>
            scoped(r) &&
            paramsOf(r.path).includes(rule.param) &&
            ruleFor(r.path, rule.param) === rule,
        ),
    );
    expect(unused.map((r) => `${String(r.path)} :${r.param}`)).toEqual([]);
  });

  it('routes in switched-on areas take only per-factory ids (no shared fixtures)', () => {
    const bad = routes
      .filter((r) => scoped(r) && SCOPE_ENFORCED.has(r.decl!.area!))
      .flatMap((r) =>
        paramsOf(r.path).flatMap((p) => {
          const rule = ruleFor(r.path, p);
          return rule && 'lookup' in rule && 'shared' in LOOKUPS[rule.lookup]
            ? [`${r.route} :${p}`]
            : [];
        }),
      );
    expect(bad).toEqual([]);
  });

  it('every switched-on area has routes', () => {
    const areas = new Set<ScopeArea>(
      routes.filter(scoped).map((r) => r.decl!.area!),
    );
    expect([...SCOPE_ENFORCED].filter((a) => !areas.has(a))).toEqual([]);
  });
});
