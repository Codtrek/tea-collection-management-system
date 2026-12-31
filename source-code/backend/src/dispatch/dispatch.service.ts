import {
  AgentAttendanceLink,
  ATTENDANCE_LEAVE,
} from './agent-attendance-link.service';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, In, Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import type { AppRole } from '../auth/role-map';
import { actorFactoryId } from '../auth/session-check';
import { loadOwned } from '../common/factory-scope.helpers';
import { EstateMembershipEntity } from '../estates/estate-membership.entity';
import { EstateEntity } from '../estates/estate.entity';
import { RouteEntity } from '../estates/route.entity';
import { AgentDayStatusEntity } from './agent-day-status.entity';
import { AgentLocationPingEntity } from './agent-location-ping.entity';
import {
  type AgentInfo,
  AgentDirectoryService,
} from './agent-directory.service';
import { CandidateRankingService } from './candidate-ranking.service';
import { coverSummary } from './cover-summary';
import { DispatchNotifier } from './dispatch-notifier.service';
import { DispatchSettingsService } from './dispatch-settings.service';
import {
  boardStatusOf,
  freshnessOf,
  localDate,
  localTime,
  round1,
  windowIncludes,
  type PublicAssignment,
  type PublicBoard,
  type PublicBoardAgent,
  type PublicBoardCoverRequest,
  type PublicBoardRoute,
  type PublicCandidate,
  type PublicMissedCheckin,
} from './dispatch-map';
import { PositionCacheService } from './position-cache.service';
import { DayStopsService } from './day-stops.service';
import { stopCountsOf } from './day-stops';
import { centreOf } from './dispatch-map';
import { RouteAssignmentEntity } from './route-assignment.entity';
import { RouteAssignmentService } from './route-assignment.service';
import { RouteLoadService } from './route-load.service';
import {
  type ResolvedAgent,
  RouteResolverService,
} from './route-resolver.service';
import {
  isScheduledOn,
  nextScheduledDate,
  RouteScheduleService,
} from './route-schedule.service';
import { formatDay } from '../dashboard/dashboard-rules';

export interface DispatchActor {
  name: string;
  role: AppRole;
  sub?: number | null;
  /**
   * The portal caller's factory (`actorFactoryId`), set by the dispatch controller. Every route
   * and agent a portal write touches must be in it, else 404; a portal write without it is
   * refused (403).
   */
  factoryId?: number;
}

export function toPublicAssignment(a: RouteAssignmentEntity): PublicAssignment {
  return {
    id: a.id,
    routeId: a.routeId,
    agentId: a.agentId,
    type: a.type,
    status: a.status,
    validFrom: a.validFrom,
    validTo: a.validTo,
    expiresAt: a.expiresAt ? a.expiresAt.toISOString() : null,
  };
}

@Injectable()
export class DispatchService {
  constructor(
    @InjectRepository(RouteAssignmentEntity)
    private readonly assignments: Repository<RouteAssignmentEntity>,
    @InjectRepository(AgentDayStatusEntity)
    private readonly dayStatus: Repository<AgentDayStatusEntity>,
    @InjectRepository(AgentLocationPingEntity)
    private readonly pings: Repository<AgentLocationPingEntity>,
    @InjectRepository(RouteEntity)
    private readonly routes: Repository<RouteEntity>,
    @InjectRepository(EstateEntity)
    private readonly estates: Repository<EstateEntity>,
    private readonly resolver: RouteResolverService,
    private readonly load: RouteLoadService,
    private readonly ranking: CandidateRankingService,
    private readonly directory: AgentDirectoryService,
    private readonly cache: PositionCacheService,
    private readonly dayStops: DayStopsService,
    private readonly notifier: DispatchNotifier,
    private readonly settings: DispatchSettingsService,
    private readonly audit: AuditService,
    private readonly schedule: RouteScheduleService,
    private readonly attendanceLink: AgentAttendanceLink,
    private readonly assigner: RouteAssignmentService,
    @InjectRepository(EstateMembershipEntity)
    private readonly memberships: Repository<EstateMembershipEntity>,
  ) {}

  /* ── Board ─────────────────────────────────────────────────────── */

  /**
   * The board for `date` (default today). Only routes scheduled that date have an agent
   * and stops (Route-Schedule-Addendum §5); live fields (shift, kg, missed check-ins)
   * only mean something for today.
   */
  async board(
    factoryId: number,
    now: Date = new Date(),
    date: string = localDate(now),
  ): Promise<PublicBoard> {
    const isToday = date === localDate(now);
    await this.resolver.expireStale(now, factoryId);

    // the caller's factory only: its agents, routes, assignments and their day rows
    const [agents, routeRows, dayRows, allAssignments, schedules] =
      await Promise.all([
        this.factoryAgents(factoryId),
        this.routes.find({ where: { factoryId } }),
        this.dayStatus.find({ where: { day: date } }),
        this.assignments.find({ where: { factoryId } }),
        this.schedule.allSchedules(),
      ]);
    const active = allAssignments.filter((a) => a.status === 'ACTIVE');
    const routeName = new Map(
      routeRows.map((r) => [r.id, r.name ?? `Route ${r.id}`]),
    );
    const scheduleOf = (routeId: number) =>
      schedules.get(routeId) ?? { weekdays: [], overrides: [] };
    const runs = (routeId: number) => isScheduledOn(scheduleOf(routeId), date);
    const agentIds = new Set(agents.map((a) => a.agentId));
    const dayByAgent = new Map(
      dayRows.filter((d) => agentIds.has(d.agentId)).map((d) => [d.agentId, d]),
    );
    const resolved = await this.scheduledResolution(
      routeRows.map((r) => r.id),
      date,
      runs,
    );
    const agentName = new Map(agents.map((a) => [a.agentId, a.name]));

    // routes each agent is responsible for today (own + covered)
    const responsible = new Map<number, number[]>();
    for (const [routeId, r] of resolved) {
      if (!r) continue;
      responsible.set(r.agentId, [
        ...(responsible.get(r.agentId) ?? []),
        routeId,
      ]);
    }
    // own permanent routes: all of them (any day) and the one scheduled that date
    const ownRoutes = new Map<number, number[]>();
    const ownRoute = new Map<number, number>();
    for (const a of active) {
      if (a.type === 'PERMANENT' && windowIncludes(a, date)) {
        ownRoutes.set(a.agentId, [
          ...(ownRoutes.get(a.agentId) ?? []),
          a.routeId,
        ]);
        if (runs(a.routeId)) ownRoute.set(a.agentId, a.routeId);
      }
    }

    // the date's stops on every route that runs (records + fertilizer deliveries, day-stops.ts):
    // progress, "Completed" and the map all read these
    const dayStops = await this.dayStops.forRoutes(
      routeRows.filter((r) => runs(r.id)).map((r) => r.id),
      date,
    );
    const countsOf = (routeId: number) =>
      stopCountsOf(dayStops.get(routeId) ?? []);
    const boardAgents: PublicBoardAgent[] = [];
    for (const agent of agents) {
      const day = dayByAgent.get(agent.agentId);
      const mine = responsible.get(agent.agentId) ?? [];
      const coverRoute =
        mine.find((rid) => resolved.get(rid)?.covering) ?? null;
      let done = 0;
      let total = 0;
      for (const rid of mine) {
        const c = countsOf(rid);
        done += c.done;
        total += c.total;
      }
      const kg = await this.load.kgCollectedToday(agent.agentId, date);
      const position = await this.positionOn(agent.agentId, date);
      const fresh = freshnessOf(
        position ? new Date(position.recordedAt) : null,
        now,
      );
      const own = ownRoute.get(agent.agentId) ?? null;
      const label = (rid: number) => routeName.get(rid) ?? `Route ${rid}`;
      boardAgents.push({
        agentId: agent.agentId,
        employeeId: agent.employeeId,
        name: agent.name,
        routeId: own,
        routeName: own ? (routeName.get(own) ?? null) : null,
        ownRoutes: (ownRoutes.get(agent.agentId) ?? [])
          .sort((x, y) => label(x).localeCompare(label(y)))
          .map((rid) => ({ routeId: rid, name: label(rid) })),
        scheduledRoutes: mine
          .sort((x, y) => label(x).localeCompare(label(y)))
          .map((rid) => ({
            routeId: rid,
            name: label(rid),
            covering: resolved.get(rid)?.covering ?? false,
          })),
        coveringRouteId: coverRoute,
        coveringRouteName: coverRoute
          ? (routeName.get(coverRoute) ?? null)
          : null,
        status: boardStatusOf({
          absent: day?.status === 'ABSENT',
          // "Not scheduled" = holds routes, none run that date; no routes at all stays "Not started"
          scheduled:
            own !== null || (ownRoutes.get(agent.agentId) ?? []).length === 0,
          covering: coverRoute !== null,
          shiftStarted: !!day?.shiftStartedAt,
          shiftEnded: !!day?.shiftEndedAt,
          stopsDone: done,
          stopsTotal: total,
        }),
        absent: day?.status === 'ABSENT',
        onLeave: day?.status === 'ABSENT' && day.reason === ATTENDANCE_LEAVE,
        stopsDone: done,
        stopsTotal: total,
        kgCollected: kg,
        shiftStartedAt: day?.shiftStartedAt?.toISOString() ?? null,
        lastSeen: position?.recordedAt ?? null,
        freshness: fresh.level,
        ageMin: fresh.ageMin,
        position: position
          ? {
              lat: position.lat,
              lng: position.lng,
              accuracyM: position.accuracyM,
            }
          : null,
      });
    }

    const boardRoutes: PublicBoardRoute[] = routeRows.map((r) => {
      const res = resolved.get(r.id) ?? null;
      const scheduled = runs(r.id);
      const stops = dayStops.get(r.id) ?? [];
      const counts = countsOf(r.id);
      return {
        routeId: r.id,
        name: r.name ?? `Route ${r.id}`,
        scheduled,
        nextCollectionDay: nextScheduledDate(scheduleOf(r.id), date),
        agentId: res?.agentId ?? null,
        agentName: res ? (agentName.get(res.agentId) ?? null) : null,
        covered: res?.covering ?? false,
        stopsDone: counts.done,
        stopsTotal: counts.total,
        stops,
      };
    });

    const coverRequests: PublicBoardCoverRequest[] = allAssignments
      .filter(
        (a) =>
          a.type === 'COVER' &&
          a.validFrom === date &&
          (a.status === 'PENDING' ||
            a.status === 'DECLINED' ||
            a.status === 'EXPIRED'),
      )
      .map((a) => ({
        id: a.id,
        routeId: a.routeId,
        routeName: routeName.get(a.routeId) ?? `Route ${a.routeId}`,
        agentId: a.agentId,
        agentName: agentName.get(a.agentId) ?? `Agent ${a.agentId}`,
        status: a.status as PublicBoardCoverRequest['status'],
        expiresAt: a.expiresAt ? a.expiresAt.toISOString() : null,
        requestedBy: a.createdBy,
      }))
      .sort((x, y) => y.id - x.id);

    return {
      date,
      generatedAt: now.toISOString(),
      agents: boardAgents,
      routes: boardRoutes,
      coverRequests,
      mapCentre: await this.mapCentre(
        factoryId,
        routeRows.map((r) => r.id),
      ),
      missedCheckins: isToday
        ? await this.missedCheckins(factoryId, now, {
            agents,
            dayByAgent,
            resolved,
            routeName,
          })
        : [],
    };
  }

  /** Who runs each route on `date` — null for every route that isn't scheduled that date. */
  private async scheduledResolution(
    routeIds: number[],
    date: string,
    runs: (routeId: number) => boolean,
  ): Promise<Map<number, ResolvedAgent | null>> {
    const resolved = await this.resolver.getAgentsForRoutes(routeIds, date);
    for (const routeId of routeIds) {
      if (!runs(routeId)) resolved.set(routeId, null);
    }
    return resolved;
  }

  /** Alert (never automatic absence): agents due on a SCHEDULED route who haven't started a shift by the cutoff. */
  async missedCheckins(
    factoryId: number,
    now: Date = new Date(),
    pre?: {
      agents: AgentInfo[];
      dayByAgent: Map<number, AgentDayStatusEntity>;
      resolved: Map<number, ResolvedAgent | null>;
      routeName: Map<number, string>;
    },
  ): Promise<PublicMissedCheckin[]> {
    const { shiftStartTime } = await this.settings.get(factoryId);
    if (localTime(now) <= shiftStartTime) return [];
    const date = localDate(now);

    let agents = pre?.agents;
    let dayByAgent = pre?.dayByAgent;
    let resolved = pre?.resolved;
    let routeName = pre?.routeName;
    if (!agents || !dayByAgent || !resolved || !routeName) {
      const routeRows = await this.routes.find({ where: { factoryId } });
      const factoryAgents = await this.factoryAgents(factoryId);
      const agentIds = new Set(factoryAgents.map((a) => a.agentId));
      agents = factoryAgents;
      dayByAgent = new Map(
        (await this.dayStatus.find({ where: { day: date } }))
          .filter((d) => agentIds.has(d.agentId))
          .map((d) => [d.agentId, d]),
      );
      const scheduled = await this.schedule.scheduledRoutesOn(date);
      resolved = await this.scheduledResolution(
        routeRows.map((r) => r.id),
        date,
        (routeId) => scheduled.has(routeId),
      );
      routeName = new Map(
        routeRows.map((r) => [r.id, r.name ?? `Route ${r.id}`]),
      );
    }

    const out: PublicMissedCheckin[] = [];
    for (const agent of agents) {
      const day = dayByAgent.get(agent.agentId);
      if (day?.status === 'ABSENT' || day?.shiftStartedAt) continue;
      const routeId = [...resolved.entries()].find(
        ([, r]) => r?.agentId === agent.agentId,
      )?.[0];
      if (routeId === undefined) continue;
      out.push({
        agentId: agent.agentId,
        name: agent.name,
        routeName: routeName.get(routeId) ?? null,
        shiftStartTime,
      });
    }
    return out;
  }

  /**
   * The factory's coordinates if Factory Setup has them, else the middle of the active estates
   * on the factory's routes.
   */
  private async mapCentre(
    factoryId: number,
    routeIds: number[],
  ): Promise<PublicBoard['mapCentre']> {
    const factory = await this.settings.factoryLocation(factoryId);
    if (factory) return { ...factory, source: 'factory' };
    if (routeIds.length === 0) return null;
    const centre = centreOf(
      (await this.estates.find({ where: { routeId: In(routeIds) } }))
        .filter(
          (e) => e.status === 'active' && e.lat !== null && e.lng !== null,
        )
        .map((e) => ({ lat: Number(e.lat), lng: Number(e.lng) })),
    );
    return centre ? { ...centre, source: 'estates' } : null;
  }

  /**
   * The latest fix recorded ON `date` (factory time) — never an earlier day's, so an agent last
   * seen yesterday has no position today ("No location today"). Positions are never invented.
   */
  private async positionOn(
    agentId: number,
    date: string,
  ): Promise<{
    lat: number;
    lng: number;
    recordedAt: string;
    accuracyM: number | null;
  } | null> {
    // the cache holds the newest fix; use it when it is from `date`, else ask the history
    const cached = await this.cache.getLatest(agentId);
    if (cached && localDate(new Date(cached.recordedAt)) === date) {
      return {
        lat: cached.lat,
        lng: cached.lng,
        recordedAt: cached.recordedAt,
        accuracyM: cached.accuracyM ?? null,
      };
    }
    const row = await this.pings.findOne({
      where: {
        agentId,
        recordedAt: Between(
          new Date(`${date}T00:00:00+05:30`),
          new Date(`${date}T23:59:59.999+05:30`),
        ),
      },
      order: { recordedAt: 'DESC' },
    });
    return row
      ? {
          lat: Number(row.lat),
          lng: Number(row.lng),
          recordedAt: row.recordedAt.toISOString(),
          accuracyM: row.accuracyM !== null ? Number(row.accuracyM) : null,
        }
      : null;
  }

  /* ── Absence ───────────────────────────────────────────────────── */

  async markAbsent(
    agentId: number,
    reason: string | undefined,
    actor: DispatchActor,
    now: Date = new Date(),
  ): Promise<{ agentId: number; date: string; status: 'ABSENT' }> {
    const agent = await this.requireAgent(agentId, actorFactoryId(actor));
    const date = localDate(now);
    await this.upsertDay(agentId, date, {
      status: 'ABSENT',
      source: 'officer',
      reason: reason ?? null,
      markedBy: actor.name,
    });
    // One record, two views: the board's absence is the agent's attendance for the day.
    await this.attendanceLink.recordFromDispatch(
      agentId,
      date,
      'ABSENT',
      reason ?? null,
      actor.name,
    );
    // An absent agent can't be covering someone else — hand that route back.
    await this.cancelCoversHeldBy(
      agentId,
      date,
      'Cover agent marked absent',
      now,
    );
    await this.audit.record(actor, {
      action: 'Marked agent absent',
      module: 'Dispatch',
      record: agent.name,
      details: reason ?? undefined,
    });
    return { agentId, date, status: 'ABSENT' };
  }

  async markAvailable(
    agentId: number,
    actor: DispatchActor,
    now: Date = new Date(),
  ): Promise<{ agentId: number; date: string; status: 'AVAILABLE' }> {
    const agent = await this.requireAgent(agentId, actorFactoryId(actor));
    const date = localDate(now);
    await this.upsertDay(agentId, date, {
      status: 'AVAILABLE',
      source: null,
      reason: null,
      markedBy: actor.name,
    });
    await this.attendanceLink.recordFromDispatch(
      agentId,
      date,
      'AVAILABLE',
      null,
      actor.name,
    );
    await this.endCoversForReturningAgent(agentId, date, now);
    await this.audit.record(actor, {
      action: 'Marked agent available again',
      module: 'Dispatch',
      record: agent.name,
    });
    return { agentId, date, status: 'AVAILABLE' };
  }

  /**
   * Attendance → the board (Attendance-Leave-Addendum): an agent marked Absent / on leave in
   * attendance shows ABSENT for that date and, from today on, hands back any cover he holds; a
   * later Present lifts it again. No-op for an employee who isn't an agent.
   */
  async syncFromAttendance(
    employeeId: number,
    date: string,
    status: Parameters<AgentAttendanceLink['mirrorToDispatch']>[2],
    markedBy: string,
    now: Date = new Date(),
  ): Promise<void> {
    const changed = await this.attendanceLink.mirrorToDispatch(
      employeeId,
      date,
      status,
      markedBy,
    );
    if (!changed || date < localDate(now)) return;
    if (changed.absent) {
      await this.cancelCoversHeldBy(
        changed.agentId,
        date,
        status === 'Leave'
          ? 'Cover agent is on leave'
          : 'Cover agent marked absent',
        now,
      );
    }
  }

  /** Covers on the returning agent's own route end early (no later than today). */
  async endCoversForReturningAgent(
    agentId: number,
    date: string,
    now: Date,
  ): Promise<number> {
    const all = await this.assignments.find();
    const ownRoutes = all
      .filter(
        (a) =>
          a.type === 'PERMANENT' &&
          a.status === 'ACTIVE' &&
          a.agentId === agentId &&
          windowIncludes(a, date),
      )
      .map((a) => a.routeId);
    const covers = all.filter(
      (a) =>
        a.type === 'COVER' &&
        ownRoutes.includes(a.routeId) &&
        (a.status === 'ACTIVE' || a.status === 'PENDING') &&
        windowIncludes(a, date),
    );
    for (const c of covers) {
      c.status = 'CANCELLED';
      c.respondedAt = now;
      c.reason = `${c.reason ? `${c.reason} · ` : ''}Original agent available again`;
      await this.assignments.save(c);
      await this.notifier.notifyAgent(c.agentId, {
        type: 'cover_response',
        title: 'Cover ended',
        body: 'The original agent is back — you no longer cover that route today.',
        referenceId: c.id,
        referenceType: 'route_assignments',
      });
    }
    return covers.length;
  }

  private async cancelCoversHeldBy(
    agentId: number,
    date: string,
    why: string,
    now: Date,
  ): Promise<void> {
    const held = (await this.assignments.find()).filter(
      (a) =>
        a.type === 'COVER' &&
        a.agentId === agentId &&
        (a.status === 'ACTIVE' || a.status === 'PENDING') &&
        windowIncludes(a, date),
    );
    for (const c of held) {
      c.status = 'CANCELLED';
      c.respondedAt = now;
      c.reason = `${c.reason ? `${c.reason} · ` : ''}${why}`;
      await this.assignments.save(c);
    }
  }

  /* ── Cover ─────────────────────────────────────────────────────── */

  async candidates(
    routeId: number,
    factoryId: number,
    now: Date = new Date(),
  ): Promise<PublicCandidate[]> {
    const route = await this.requireRoute(routeId, factoryId);
    await this.resolver.expireStale(now, factoryId);
    await this.assertScheduledToday(route, localDate(now));
    return this.ranking.rank(routeId, localDate(now));
  }

  /** An absence cover request (the agent accepts or declines) — `RouteAssignmentService`. */
  async createCoverRequest(
    input: { routeId: number; agentId: number; reason?: string },
    actor: DispatchActor,
    now: Date = new Date(),
  ): Promise<PublicAssignment> {
    const factoryId = actorFactoryId(actor);
    const route = await this.requireRoute(input.routeId, factoryId);
    const target = await this.requireAgent(input.agentId, factoryId);
    return toPublicAssignment(
      await this.assigner.requestCover(route, target, input, actor, now),
    );
  }

  /* ── Reassignment ──────────────────────────────────────────────── */

  /**
   * "Today only" → an immediately-active COVER; "From now on" → ends the open PERMANENT
   * and starts a new one. Once the route has started collecting today, "today only" is refused
   * and "from now on" starts tomorrow (today stays with the agent already on it). Unlike an
   * absence cover, an officer's reassignment is an instruction, not a request — it takes
   * effect at once and the agent is notified (`route_reassigned`). The rules and the writes
   * live in `RouteAssignmentService`, shared with the Routes module.
   */
  async reassign(
    routeId: number,
    input: { agentId: number; scope: 'today' | 'permanent' },
    actor: DispatchActor,
    now: Date = new Date(),
  ): Promise<PublicAssignment> {
    const factoryId = actorFactoryId(actor);
    const route = await this.requireRoute(routeId, factoryId);
    const target = await this.requireAgent(input.agentId, factoryId);
    const saved =
      input.scope === 'today'
        ? await this.assigner.coverToday(route, target, actor, now)
        : await this.assigner.assignPrimary(
            route,
            target,
            actor,
            { whenStarted: 'tomorrow' },
            now,
          );
    return toPublicAssignment(saved);
  }

  /**
   * Who handles a route on a date — powers COL-02's "Today's agent: <name> (covering)". A route
   * of another factory (or none) is 404.
   */
  async agentForRoute(
    routeId: number,
    date: string,
    factoryId: number,
  ): Promise<{ agentId: number; name: string; covering: boolean } | null> {
    await this.requireRoute(routeId, factoryId);
    return this.agentOn(routeId, date);
  }

  private async agentOn(
    routeId: number,
    date: string,
  ): Promise<{ agentId: number; name: string; covering: boolean } | null> {
    const res = await this.resolver.getAgentForRoute(routeId, date);
    if (!res) return null;
    const name = (await this.directory.names()).get(res.agentId) ?? 'Unknown';
    return { agentId: res.agentId, name, covering: res.covering };
  }

  /**
   * COL-02 estate-first form: the picked estate's route (read-only, never chosen by the
   * user) and who handles it on `date` — with `covering` when a cover is active.
   */
  async routeAgentForEstate(
    estateId: number,
    date: string,
    factoryId: number,
  ): Promise<{
    estateId: number;
    estateName: string;
    selfDelivery: boolean;
    routeId: number | null;
    routeName: string | null;
    /** does the route run on `date`? */
    scheduled: boolean;
    /** when it doesn't: its next collection day, and who runs it then */
    nextScheduledDate: string | null;
    nextAgent: { agentId: number; name: string; covering: boolean } | null;
    agent: { agentId: number; name: string; covering: boolean } | null;
  }> {
    // an estate this factory doesn't work with (no approved or suspended link) is unknown
    const link = await this.memberships.findOne({
      where: {
        estateId,
        factoryId,
        status: In(['approved', 'suspended']),
      },
    });
    const estate = link
      ? await this.estates.findOne({ where: { id: estateId } })
      : null;
    if (!estate) throw new NotFoundException(`No estate ${estateId}.`);
    const base = {
      estateId: estate.id,
      estateName: estate.name,
      selfDelivery: estate.selfDelivery,
      routeId: estate.routeId,
      routeName: estate.routeName,
    };
    if (estate.routeId === null || estate.selfDelivery) {
      return {
        ...base,
        scheduled: false,
        nextScheduledDate: null,
        nextAgent: null,
        agent: null,
      };
    }
    if (await this.schedule.isScheduled(estate.routeId, date)) {
      return {
        ...base,
        scheduled: true,
        nextScheduledDate: null,
        nextAgent: null,
        agent: await this.agentOn(estate.routeId, date),
      };
    }
    const next = await this.schedule.nextCollectionDay(estate.routeId, date);
    return {
      ...base,
      scheduled: false,
      nextScheduledDate: next,
      nextAgent: next ? await this.agentOn(estate.routeId, next) : null,
      agent: null,
    };
  }

  /* ── internals ─────────────────────────────────────────────────── */

  /** Covers are today-only, and only for a route that actually runs today. */
  private async assertScheduledToday(
    route: RouteEntity,
    today: string,
  ): Promise<void> {
    if (await this.schedule.isScheduled(route.id, today)) return;
    const next = await this.schedule.nextCollectionDay(route.id, today);
    throw new ConflictException(
      `${route.name ?? `Route ${route.id}`} isn't scheduled today${next ? ` (next collection day: ${formatDay(next)})` : ''}, so it needs no cover or reassignment today.`,
    );
  }

  /** The route **in this factory**, or 404 (another factory's route answers like a missing one). */
  async requireRoute(routeId: number, factoryId: number): Promise<RouteEntity> {
    return loadOwned(this.routes, routeId, factoryId, `No route ${routeId}.`);
  }

  /** The agent **in this factory**, or 404 (another factory's agent answers like a missing one). */
  private async requireAgent(
    agentId: number,
    factoryId: number,
  ): Promise<AgentInfo> {
    const agent = await this.directory.byId(agentId);
    if (!agent || agent.factoryId !== factoryId) {
      throw new NotFoundException(`No collection agent ${agentId}.`);
    }
    return agent;
  }

  private async factoryAgents(factoryId: number): Promise<AgentInfo[]> {
    return (await this.directory.all()).filter(
      (a) => a.factoryId === factoryId,
    );
  }

  async upsertDay(
    agentId: number,
    day: string,
    patch: Partial<AgentDayStatusEntity>,
  ): Promise<AgentDayStatusEntity> {
    const existing = await this.dayStatus.findOne({ where: { agentId, day } });
    const row =
      existing ??
      this.dayStatus.create({
        agentId,
        day,
        status: 'AVAILABLE',
        source: null,
        reason: null,
        markedBy: null,
        shiftStartedAt: null,
        shiftEndedAt: null,
      });
    Object.assign(row, patch);
    return this.dayStatus.save(row);
  }
}

export { round1 };
export { coverSummary };
