import {
  LOOKUPS,
  PARAM_RULES,
  paramsOf,
  ruleFor,
} from '../../test/cross-factory.fixtures';
import { Controller, Get } from '@nestjs/common';
import { loadRoutes, routesOf, type RouteInfo } from '../../test/route-walk';
import { AdminJwtGuard } from '../admin-auth/admin-jwt.guard';
import { AgentJwtGuard } from './agent-jwt.guard';
import { SCOPE_ENFORCED, type ScopeArea } from './factory-scope';
import { JwtAuthGuard } from './jwt-auth.guard';
import { PlatformJwtGuard } from './platform-jwt.guard';

/**
 * Multi-factory separation: every route says whom it serves (`@Scope`), so a new endpoint can't
 * ship without someone deciding whose data it may touch. Factory and agent routes also name
 * their area, and every `:param` they take has a cross-factory sweep fixture.
 */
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

  // F8b-1: the interceptor refuses a factory or agent route in a switched-on area whose caller has
  // no factory. Proof that no route in use is blocked: each such route sits behind a guard that
  // reads the caller's factory from the database on every request and refuses a login without
  // one at sign-in and on each request (401, `assertFactoryOpen`), so a caller who gets past it
  // always has a factory. Owner, platform, public and self routes are never refused.
  it('every route that can refuse a caller with no factory is behind JwtAuthGuard or AgentJwtGuard', () => {
    const refusable = routes.filter(
      (r) => scoped(r) && SCOPE_ENFORCED.has(r.decl!.area!),
    );
    expect(refusable.length).toBeGreaterThan(200);
    const bad = refusable.filter(
      (r) =>
        !r.guards.includes(JwtAuthGuard) && !r.guards.includes(AgentJwtGuard),
    );
    expect(bad.map((r) => `${r.route} (${r.where})`)).toEqual([]);
  });

  it('estate-app and platform routes are never refusable (they are owner / platform / public / self)', () => {
    const appOrPlatform = routes.filter(
      (r) =>
        !r.guards.includes(JwtAuthGuard) && !r.guards.includes(AgentJwtGuard),
    );
    const refusable = appOrPlatform.filter(
      (r) => scoped(r) && SCOPE_ENFORCED.has(r.decl!.area!),
    );
    expect(refusable.map((r) => r.route)).toEqual([]);
  });

  it('the check above fails for a route without @Scope (a new endpoint cannot ship undeclared)', () => {
    @Controller('f8b-guard-test')
    class UndeclaredController {
      @Get()
      list() {
        return [];
      }
    }
    const fake = routesOf(UndeclaredController, 'fake.controller.ts');
    expect(fake).toHaveLength(1);
    expect(fake.filter((r) => !r.decl).map((r) => r.route)).toEqual([
      'GET /f8b-guard-test',
    ]);
  });

  it('every switched-on area has routes', () => {
    const areas = new Set<ScopeArea>(
      routes.filter(scoped).map((r) => r.decl!.area!),
    );
    expect([...SCOPE_ENFORCED].filter((a) => !areas.has(a))).toEqual([]);
  });
});
