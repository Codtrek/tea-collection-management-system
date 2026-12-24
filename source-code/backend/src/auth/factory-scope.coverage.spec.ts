import {
  LOOKUPS,
  PARAM_RULES,
  paramsOf,
  ruleFor,
} from '../../test/cross-factory.fixtures';
import { loadRoutes, type RouteInfo } from '../../test/route-walk';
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

  it('every switched-on area has routes', () => {
    const areas = new Set<ScopeArea>(
      routes.filter(scoped).map((r) => r.decl!.area!),
    );
    expect([...SCOPE_ENFORCED].filter((a) => !areas.has(a))).toEqual([]);
  });
});
