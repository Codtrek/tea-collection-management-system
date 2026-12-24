import {
  Injectable,
  Logger,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable } from 'rxjs';
import { finalize } from 'rxjs/operators';
import {
  SCOPE_META,
  factoryScopeStorage,
  type FactoryScopeContext,
  type ScopeDeclaration,
} from './factory-scope';

/** At most one cross-factory report per route template in this window. */
const REPORT_EVERY_MS = 60_000;

/**
 * Multi-factory separation, step 0: **log only**. For every HTTP request it reads the route's
 * `@Scope`, records the caller's factory (set by the auth guards from the database) in a request
 * context, and logs:
 * - a route that declares no scope (once per route);
 * - a factory or agent route whose caller has no factory;
 * - rows of another factory read while answering a factory or agent route
 *   (`factory-leak.subscriber.ts` counts them; reported at most once a minute per route).
 * It never refuses a request and never changes an answer.
 */
@Injectable()
export class FactoryScopeInterceptor implements NestInterceptor {
  private readonly logger = new Logger('FactoryScope');
  private readonly undeclaredSeen = new Set<string>();
  private readonly lastReport = new Map<string, number>();

  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest<{
      method?: string;
      url?: string;
      route?: { path?: string };
      user?: { factoryId?: unknown };
    }>();
    const route = `${req.method ?? '?'} ${req.route?.path ?? String(req.url ?? '').split('?')[0]}`;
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
      if (!this.undeclaredSeen.has(route)) {
        this.undeclaredSeen.add(route);
        this.logger.warn(`${route} declares no @Scope.`);
      }
    } else if (
      (decl.kind === 'factory' || decl.kind === 'agent') &&
      ctx.actorFactoryId === undefined
    ) {
      this.logger.warn(
        `${route} is a ${decl.kind} route, but the caller has no factory.`,
      );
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
    if (ctx.crossFactoryReads.size === 0) return;
    const now = Date.now();
    const last = this.lastReport.get(ctx.route) ?? 0;
    if (now - last < REPORT_EVERY_MS) return;
    this.lastReport.set(ctx.route, now);
    const rows = [...ctx.crossFactoryReads.entries()]
      .map(([entity, n]) => `${entity} x${n}`)
      .join(', ');
    this.logger.warn(
      `${ctx.route} (${ctx.area ?? 'no area'}) read rows of another factory: ${rows}.`,
    );
  }
}
