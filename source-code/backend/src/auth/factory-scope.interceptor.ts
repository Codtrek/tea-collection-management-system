import {
  ForbiddenException,
  Injectable,
  Logger,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { Observable, throwError } from 'rxjs';
import { finalize } from 'rxjs/operators';
import {
  SCOPE_ENFORCED,
  SCOPE_META,
  factoryScopeStorage,
  type FactoryScopeContext,
  type ScopeDeclaration,
} from './factory-scope';

/** At most one warning of each kind per route template in this window. */
const REPORT_EVERY_MS = 60_000;

/** `FACTORY_SCOPE_LOG=off` switches the logging off (the refusals below stay). */
export const FACTORY_SCOPE_LOG_ENV = 'FACTORY_SCOPE_LOG';

/** A route with no `@Scope` (the coverage test stops one from shipping; this is the second lock). */
export const UNDECLARED_ROUTE_MESSAGE = "This page isn't available.";

/** A factory or agent route whose caller has no factory. */
export const NO_FACTORY_MESSAGE =
  "Your login isn't linked to a factory. Please contact your administrator.";

/**
 * Multi-factory separation. For every HTTP request it reads the route's `@Scope`, records the
 * caller's factory (set by the auth guards from the database) in a request context, and:
 * - **refuses** (403) a route that declares no scope, and logs it once per route;
 * - **refuses** (403) a factory or agent route in a separated area (`SCOPE_ENFORCED`) whose
 *   caller has no factory, logged at most once a minute per route. Sign-in and the per-request
 *   session checks already refuse such logins (`assertFactoryOpen`); this is the second lock.
 *   Owner, platform, public and self routes are never refused here;
 * - logs rows of another factory read while answering a factory or agent route
 *   (`factory-leak.subscriber.ts` counts them; reported at most once a minute per route).
 * It never changes an answer.
 *
 * A log line holds only the method, the route TEMPLATE (`/routes/:id`, never the URL), the scope,
 * entity class names and counts: no ids, names, factories or values. `FACTORY_SCOPE_LOG=off`
 * stops the logging only: the context stays, because `FactoryStampSubscriber` gives new records
 * their factory from it.
 */
@Injectable()
export class FactoryScopeInterceptor implements NestInterceptor {
  private readonly logger = new Logger('FactoryScope');
  private readonly undeclaredSeen = new Set<string>();
  private readonly lastReport = new Map<string, number>();
  private readonly enabled: boolean;

  constructor(
    private readonly reflector: Reflector,
    config: ConfigService,
  ) {
    const v = config.get<string>(FACTORY_SCOPE_LOG_ENV);
    this.enabled = (v ?? '').trim().toLowerCase() !== 'off';
  }

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest<{
      method?: string;
      url?: string;
      route?: { path?: string };
      user?: { factoryId?: unknown };
    }>();
    // the template only: a URL could carry an id
    const route = `${req.method ?? '?'} ${req.route?.path ?? '(unmatched route)'}`;
    const decl = this.reflector.getAllAndOverride<ScopeDeclaration | undefined>(
      SCOPE_META,
      [context.getHandler(), context.getClass()],
    );
    const factoryId = req.user?.factoryId;
    const ctx: FactoryScopeContext = {
      route,
      kind: decl?.kind,
      area: decl?.area,
      actorFactoryId:
        typeof factoryId === 'number' && Number.isInteger(factoryId)
          ? factoryId
          : undefined,
      crossFactoryReads: new Map(),
      allowed: 0,
    };

    if (!decl) {
      if (this.enabled && !this.undeclaredSeen.has(route)) {
        this.undeclaredSeen.add(route);
        this.logger.warn(`${route} declares no @Scope.`);
      }
      return throwError(() => new ForbiddenException(UNDECLARED_ROUTE_MESSAGE));
    }
    if (
      (decl.kind === 'factory' || decl.kind === 'agent') &&
      ctx.actorFactoryId === undefined
    ) {
      if (this.enabled && this.due(`no-factory ${route}`)) {
        this.logger.warn(
          `${route} is a ${decl.kind} route, but the caller has no factory.`,
        );
      }
      if (decl.area !== undefined && SCOPE_ENFORCED.has(decl.area)) {
        return throwError(() => new ForbiddenException(NO_FACTORY_MESSAGE));
      }
    }

    return new Observable<unknown>((subscriber) =>
      factoryScopeStorage.run(ctx, () =>
        next
          .handle()
          .pipe(finalize(() => this.report(ctx)))
          .subscribe(subscriber),
      ),
    );
  }

  private report(ctx: FactoryScopeContext): void {
    if (!this.enabled || ctx.crossFactoryReads.size === 0) return;
    if (!this.due(`cross ${ctx.route}`)) return;
    const rows = [...ctx.crossFactoryReads.entries()]
      .map(([entity, n]) => `${entity} x${n}`)
      .join(', ');
    this.logger.warn(
      `${ctx.route} (${ctx.area ?? 'no area'}) read rows of another factory: ${rows}.`,
    );
  }

  /** True at most once per window for each key (keys are bounded by the route templates). */
  private due(key: string): boolean {
    const now = Date.now();
    if (now - (this.lastReport.get(key) ?? 0) < REPORT_EVERY_MS) return false;
    this.lastReport.set(key, now);
    return true;
  }
}
