import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { AuditModuleName } from '../audit/audit-map';
import { AuditService } from '../audit/audit.service';
import type { AppRole } from '../auth/role-map';
import { RouteEntity } from '../estates/route.entity';
import { AgentDayStatusEntity } from './agent-day-status.entity';
import type { AgentInfo } from './agent-directory.service';
import { CandidateRankingService } from './candidate-ranking.service';
import { coverSummary } from './cover-summary';
import { DispatchNotifier } from './dispatch-notifier.service';
import { DispatchSettingsService } from './dispatch-settings.service';
import { addDays, localDate, windowIncludes } from './dispatch-map';
import { RouteAssignmentEntity } from './route-assignment.entity';
import { RouteLoadService } from './route-load.service';
import { RouteResolverService } from './route-resolver.service';
import { RouteScheduleService } from './route-schedule.service';
import { UNASSIGNED_ACTION } from '../route-management/assignment-ends';
import { formatDay } from '../dashboard/dashboard-rules';

export interface AssignmentActor {
  name: string;
  role: AppRole;
  sub?: number | null;
}

/** What to do when someone has already collected on the route today. */
export type WhenStarted = 'refuse' | 'tomorrow';

const label = (route: RouteEntity) => route.name ?? `Route ${route.id}`;

const isLive = (a: RouteAssignmentEntity) =>
  a.status === 'ACTIVE' || a.status === 'PENDING';

/**
 * THE write path for `route_assignments`: who runs a route, primary (PERMANENT) and cover
 * (Routes-Addendum §3). Dispatch's reassign and cover request and the Routes module's agent
 * picker all come here, so the one-cover-per-day rule, the weekday clash and the "applies from
 * tomorrow" rule live in one place. Reads stay with `RouteResolverService`.
 */
@Injectable()
export class RouteAssignmentService {
  constructor(
    @InjectRepository(RouteAssignmentEntity)
    private readonly assignments: Repository<RouteAssignmentEntity>,
    @InjectRepository(AgentDayStatusEntity)
    private readonly dayStatus: Repository<AgentDayStatusEntity>,
    @InjectRepository(RouteEntity)
    private readonly routes: Repository<RouteEntity>,
    private readonly resolver: RouteResolverService,
    private readonly ranking: CandidateRankingService,
    private readonly load: RouteLoadService,
    private readonly schedule: RouteScheduleService,
    private readonly notifier: DispatchNotifier,
    private readonly audit: AuditService,
    private readonly settings: DispatchSettingsService,
  ) {}

  /**
   * "Today only": an immediately-active one-day COVER over the owner. Refused once the route
   * has started collecting today; one cover per agent per day.
   */
  async coverToday(
    route: RouteEntity,
    target: AgentInfo,
    actor: AssignmentActor,
    now: Date = new Date(),
  ): Promise<RouteAssignmentEntity> {
    this.assertSameFactory(route, target);
    const date = localDate(now);
    const routeLabel = label(route);
    if (await this.load.hasCollectionStarted(route.id, date)) {
      throw this.startedConflict(route);
    }
    await this.assertCanWork(target, date, date);

    const live = (
      await this.assignments.find({ where: { routeId: route.id } })
    ).filter((a) => isLive(a) && windowIncludes(a, date));
    const currentPermanent = live.find(
      (a) => a.type === 'PERMANENT' && a.status === 'ACTIVE',
    );

    await this.assertScheduledToday(route, date);
    const current = await this.resolver.getAgentForRoute(route.id, date);
    if (current?.agentId === target.agentId) {
      throw new ConflictException(
        `${target.name} already handles ${routeLabel} today.`,
      );
    }
    const others = await this.assignments.find({
      where: { agentId: target.agentId },
    });
    if (
      others.some(
        (a) => a.type === 'COVER' && isLive(a) && windowIncludes(a, date),
      )
    ) {
      throw new ConflictException(
        `${target.name} already covers a route today (one cover per day).`,
      );
    }
    for (const c of live.filter((a) => a.type === 'COVER')) {
      c.status = 'CANCELLED';
      c.respondedAt = now;
      c.reason = `${c.reason ? `${c.reason} · ` : ''}Replaced by an officer reassignment`;
      await this.assignments.save(c);
    }
    const saved = await this.assignments.save(
      this.assignments.create({
        routeId: route.id,
        factoryId: route.factoryId,
        agentId: target.agentId,
        type: 'COVER',
        status: 'ACTIVE',
        validFrom: date,
        validTo: date,
        createdBy: actor.name,
        createdByUserId: actor.sub ?? null,
        acceptedAt: now,
        respondedAt: now,
        expiresAt: null,
        reason: 'Reassigned for today only',
        coversAssignmentId: currentPermanent?.id ?? null,
        stopScope: null,
      }),
    );
    await this.notifier.notifyAgent(target.agentId, {
      type: 'route_reassigned',
      title: `${routeLabel} is yours today`,
      body: `${actor.name} assigned you ${routeLabel} for today.`,
      referenceId: saved.id,
      referenceType: 'route_assignments',
    });
    await this.audit.record(actor, {
      action: 'Reassigned route (today only)',
      module: 'Dispatch',
      record: `${routeLabel} → ${target.name}`,
    });
    return saved;
  }

  /**
   * The route's primary agent "from now on": the old primary ends the day before, covers
   * standing in for him from then on are cancelled, and a new open PERMANENT starts. When the
   * route has started collecting today, `whenStarted` says whether to refuse (Dispatch, until
   * its behaviour change) or to start tomorrow.
   */
  async assignPrimary(
    route: RouteEntity,
    target: AgentInfo,
    actor: AssignmentActor,
    opts: {
      whenStarted: WhenStarted;
      reason?: string | null;
      module?: AuditModuleName;
      recordHref?: string;
    },
    now: Date = new Date(),
  ): Promise<RouteAssignmentEntity> {
    this.assertSameFactory(route, target);
    const today = localDate(now);
    const routeLabel = label(route);
    let from = today;
    if (await this.load.hasCollectionStarted(route.id, today)) {
      if (opts.whenStarted === 'refuse') throw this.startedConflict(route);
      from = addDays(today, 1);
    }
    await this.assertCanWork(target, today, from);

    const rows = await this.assignments.find({ where: { routeId: route.id } });
    const holder = this.primaryOn(rows, from);
    if (holder?.agentId === target.agentId) {
      throw new ConflictException(`${target.name} already owns ${routeLabel}.`);
    }
    // One agent may hold several routes, but runs only one per date (Route-Schedule-Addendum §4).
    const clash = await this.schedule.agentClash(
      target.agentId,
      route.id,
      from,
      {
        assumeHolds: true,
      },
    );
    if (clash) {
      const other = await this.routes.findOne({
        where: { id: clash.otherRouteId },
      });
      throw new ConflictException(
        `${target.name} already runs ${other?.name ?? `Route ${clash.otherRouteId}`} on ${clash.date}, the same day as ${routeLabel}. Change one of the two schedules first.`,
      );
    }

    const ended = await this.closePrimaries(rows, from, now);
    // covers that were standing in for the old owner from then on no longer apply
    for (const c of rows.filter(
      (a) => a.type === 'COVER' && isLive(a) && this.coversFrom(a, from, today),
    )) {
      c.status = 'CANCELLED';
      c.respondedAt = now;
      c.reason = `${c.reason ? `${c.reason} · ` : ''}Route permanently reassigned`;
      await this.assignments.save(c);
    }
    const saved = await this.assignments.save(
      this.assignments.create({
        routeId: route.id,
        factoryId: route.factoryId,
        agentId: target.agentId,
        type: 'PERMANENT',
        status: 'ACTIVE',
        validFrom: from,
        validTo: null,
        createdBy: actor.name,
        createdByUserId: actor.sub ?? null,
        acceptedAt: now,
        respondedAt: now,
        expiresAt: null,
        reason: opts.reason?.trim() || 'Permanent reassignment',
        coversAssignmentId: null,
        stopScope: null,
      }),
    );

    const later = from !== today;
    await this.notifier.notifyAgent(target.agentId, {
      type: 'route_reassigned',
      title: later
        ? `You own ${routeLabel} from ${from}`
        : `You now own ${routeLabel}`,
      body: later
        ? `${actor.name} assigned ${routeLabel} to you from ${from}.`
        : `${actor.name} assigned ${routeLabel} to you from now on.`,
      referenceId: saved.id,
      referenceType: 'route_assignments',
    });
    const previous = ended.find((a) => a.agentId !== target.agentId);
    if (previous) {
      await this.notifier.notifyAgent(previous.agentId, {
        type: 'route_reassigned',
        title: `${routeLabel} reassigned`,
        body: later
          ? `${routeLabel} is yours until the end of today — from ${from} it belongs to ${target.name}.`
          : `${routeLabel} is no longer yours — it now belongs to ${target.name}.`,
        referenceId: saved.id,
        referenceType: 'route_assignments',
      });
    }
    await this.audit.record(actor, {
      action: 'Reassigned route (permanent)',
      module: opts.module ?? 'Dispatch',
      record: `${routeLabel} → ${target.name}`,
      ...(opts.recordHref ? { recordHref: opts.recordHref } : {}),
      ...(later ? { details: `Applies from ${from}` } : {}),
      ...(opts.reason?.trim() ? { reason: opts.reason.trim() } : {}),
    });
    return saved;
  }

  /**
   * The route has no primary agent any more: the open one ends (today, or tomorrow once the
   * route is collecting) and any later-starting one is cancelled. Covers already given stay.
   * Returns the date it applies from, or null when there was no primary.
   */
  async endPrimary(
    route: RouteEntity,
    actor: AssignmentActor,
    opts: { reason: string; module?: AuditModuleName; recordHref?: string },
    now: Date = new Date(),
  ): Promise<string | null> {
    const today = localDate(now);
    const from = (await this.load.hasCollectionStarted(route.id, today))
      ? addDays(today, 1)
      : today;
    const rows = await this.assignments.find({ where: { routeId: route.id } });
    const ended = await this.closePrimaries(rows, from, now);
    if (ended.length === 0) return null;
    for (const a of ended) {
      await this.notifier.notifyAgent(a.agentId, {
        type: 'route_reassigned',
        title: `${label(route)} unassigned`,
        body:
          from === today
            ? `${label(route)} is no longer yours.`
            : `${label(route)} is yours until the end of today.`,
        referenceId: a.id,
        referenceType: 'route_assignments',
      });
    }
    await this.audit.record(actor, {
      action: UNASSIGNED_ACTION,
      module: opts.module ?? 'Routes',
      record: label(route),
      recordHref: opts.recordHref,
      details: from === today ? undefined : `Applies from ${from}`,
      // which assignments this ended: the agent's history reads the reason from here
      before: { assignmentIds: ended.map((a) => a.id) },
      reason: opts.reason,
    });
    return from;
  }

  /** An absence cover the agent must accept (one cover per day; today only). */
  async requestCover(
    route: RouteEntity,
    target: AgentInfo,
    input: { reason?: string },
    actor: AssignmentActor,
    now: Date = new Date(),
  ): Promise<RouteAssignmentEntity> {
    this.assertSameFactory(route, target);
    const date = localDate(now);
    await this.resolver.expireStale(now, route.factoryId);
    await this.assertScheduledToday(route, date);

    const existing = (
      await this.assignments.find({ where: { routeId: route.id } })
    ).find((a) => a.type === 'COVER' && isLive(a) && windowIncludes(a, date));
    if (existing) {
      throw new ConflictException(
        `${label(route)} already has a ${existing.status === 'PENDING' ? 'pending' : 'active'} cover today.`,
      );
    }

    const eligible = (await this.ranking.rank(route.id, date)).find(
      (c) => c.agentId === target.agentId,
    );
    if (!eligible) {
      throw new ConflictException(
        `${target.name} can't cover today — absent, finished their shift, or already covering a route (one cover per day).`,
      );
    }

    const { coverRequestTimeoutMin } = await this.settings.get(route.factoryId);
    const permanent = (
      await this.assignments.find({
        where: { routeId: route.id, status: 'ACTIVE' },
      })
    ).find((a) => a.type === 'PERMANENT' && windowIncludes(a, date));

    const saved = await this.assignments.save(
      this.assignments.create({
        routeId: route.id,
        factoryId: route.factoryId,
        agentId: target.agentId,
        type: 'COVER',
        status: 'PENDING',
        validFrom: date,
        validTo: date,
        createdBy: actor.name,
        createdByUserId: actor.sub ?? null,
        acceptedAt: null,
        respondedAt: null,
        expiresAt: new Date(now.getTime() + coverRequestTimeoutMin * 60_000),
        reason: input.reason ?? null,
        coversAssignmentId: permanent?.id ?? null,
        stopScope: null,
      }),
    );

    const stops = await this.load.stopCounts(route.id, date);
    const summary = coverSummary(
      label(route),
      stops.total,
      eligible.coverExpectedKg,
    );
    await this.notifier.notifyAgent(target.agentId, {
      type: 'cover_request',
      title: `Cover request: ${label(route)}`,
      body: summary,
      referenceId: saved.id,
      referenceType: 'route_assignments',
    });
    await this.audit.record(actor, {
      action: 'Sent route cover request',
      module: 'Dispatch',
      record: `${label(route)} → ${target.name}`,
      details: `${summary}${eligible.overCeiling ? ' (over the agent’s recent daily ceiling)' : ''}`,
    });
    return saved;
  }

  /* ── internals ─────────────────────────────────────────────────── */

  /** The ACTIVE PERMANENT whose window holds `date` (a later-starting one included). */
  private primaryOn(
    rows: RouteAssignmentEntity[],
    date: string,
  ): RouteAssignmentEntity | undefined {
    return rows.find(
      (a) =>
        a.type === 'PERMANENT' &&
        a.status === 'ACTIVE' &&
        windowIncludes(a, date),
    );
  }

  /**
   * End every ACTIVE PERMANENT still open on or after `from`: one that started before `from`
   * ends the day before; one starting on or after it never ran and is cancelled.
   */
  private async closePrimaries(
    rows: RouteAssignmentEntity[],
    from: string,
    now: Date,
  ): Promise<RouteAssignmentEntity[]> {
    const open = rows.filter(
      (a) =>
        a.type === 'PERMANENT' &&
        a.status === 'ACTIVE' &&
        (a.validTo === null || a.validTo >= from),
    );
    for (const a of open) {
      if (a.validFrom >= from) a.status = 'CANCELLED';
      else a.validTo = addDays(from, -1);
      a.respondedAt = now;
      await this.assignments.save(a);
    }
    return open;
  }

  /** Is this cover for a date the new primary takes over? */
  private coversFrom(
    a: RouteAssignmentEntity,
    from: string,
    today: string,
  ): boolean {
    if (from === today) return windowIncludes(a, today);
    return a.validFrom >= from || windowIncludes(a, from);
  }

  private async assertCanWork(
    target: AgentInfo,
    today: string,
    from: string,
  ): Promise<void> {
    if (!target.isAvailable) {
      throw new ConflictException(
        `${target.name} is not available for assignments.`,
      );
    }
    const day = await this.dayStatus.findOne({
      where: { agentId: target.agentId, day: from },
    });
    if (day?.status === 'ABSENT') {
      throw new ConflictException(
        from === today
          ? `${target.name} is marked absent today.`
          : `${target.name} is marked absent on ${from}.`,
      );
    }
  }

  /** Covers are today-only, and only for a route that actually runs today. */
  private async assertScheduledToday(
    route: RouteEntity,
    today: string,
  ): Promise<void> {
    if (await this.schedule.isScheduled(route.id, today)) return;
    const next = await this.schedule.nextCollectionDay(route.id, today);
    throw new ConflictException(
      `${label(route)} isn't scheduled today${next ? ` (next collection day: ${formatDay(next)})` : ''}, so it needs no cover or reassignment today.`,
    );
  }

  /** An agent of another factory is as good as unknown here. */
  private assertSameFactory(route: RouteEntity, target: AgentInfo): void {
    if (target.factoryId !== route.factoryId) {
      throw new NotFoundException(`No collection agent ${target.agentId}.`);
    }
  }

  private startedConflict(route: RouteEntity): ConflictException {
    return new ConflictException(
      `${label(route)} has already started collecting today — reassigning it mid-route would orphan the stops already done. Try again tomorrow, or arrange a cover for the remaining stops.`,
    );
  }
}
