import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import type { PublicAuditEntry } from '../audit/audit-map';
import { AuditService } from '../audit/audit.service';
import { actorFactoryId } from '../auth/session-check';
import { CollectionRecordEntity } from '../collections/collection-record.entity';
import {
  type AgentInfo,
  AgentDirectoryService,
} from '../dispatch/agent-directory.service';
import { localDate, windowIncludes } from '../dispatch/dispatch-map';
import { RouteAssignmentEntity } from '../dispatch/route-assignment.entity';
import { RouteAssignmentService } from '../dispatch/route-assignment.service';
import { RouteLoadService } from '../dispatch/route-load.service';
import { RouteScheduleWeekdayEntity } from '../dispatch/route-schedule.entity';
import { RouteScheduleService } from '../dispatch/route-schedule.service';
import { formatEstateId } from '../estates/estate-map';
import { EstateOwnerEntity } from '../estates/estate-owner.entity';
import { EstateEntity } from '../estates/estate.entity';
import { RouteEntity } from '../estates/route.entity';
import { CANCELLABLE, WITH_AGENT } from '../fertilizer/fertilizer-flow';
import { FertilizerRequestEntity } from '../fertilizer/fertilizer-request.entity';
import {
  nextRouteCode,
  normaliseRouteCode,
  ROUTE_CODE_PATTERN,
} from './route-code';
import { RoutePendingStopChangeEntity } from './route-pending-stop-change.entity';
import {
  type AssignmentEnd,
  howEnded,
  removalOf,
  UNASSIGNED_ACTION,
} from './assignment-ends';
import { archiveBlockers } from './route-rules';
import {
  type PendingStopChange,
  type RoutesActor,
  RouteStopChangeService,
} from './route-stop-change.service';
import { factorySees } from '../fertilizer/fertilizer-owner-step';

export interface PublicRouteAgent {
  agentId: number;
  /** 'EMP-0012': the employee profile this agent is */
  employeeId: string;
  name: string;
  /** first day of this primary assignment */
  since: string;
  /** set when the assignment starts later (a change made after collection started today) */
  startsLater: boolean;
}

export interface PublicRouteRow {
  id: number;
  code: string;
  name: string;
  area: string | null;
  status: 'active' | 'archived';
  /** 0 = Sunday … 6 = Saturday */
  weekdays: number[];
  estateCount: number;
  agent: PublicRouteAgent | null;
  /** the primary from tomorrow, when it differs from today's */
  nextAgent: PublicRouteAgent | null;
  pendingChangeDate: string | null;
  archivedAt: string | null;
}

export interface PublicRouteStop {
  estateId: number;
  estateNo: string;
  name: string;
  ownerName: string | null;
  location: string;
  lat: number | null;
  lng: number | null;
  stopOrder: number;
  selfDelivery: boolean;
}

export interface PublicRouteAssignment {
  id: number;
  routeId: number;
  routeCode: string;
  routeName: string;
  type: 'PERMANENT' | 'COVER';
  status: RouteAssignmentEntity['status'];
  agentId: number;
  agentName: string;
  employeeId: string | null;
  validFrom: string;
  validTo: string | null;
  createdBy: string;
  reason: string | null;
  /** How an ended primary ended (the agent's history only; Routes-Addendum §8). */
  endedBy?: AssignmentEnd | null;
}

export interface PublicRouteDetail extends PublicRouteRow {
  createdAt: string;
  stops: PublicRouteStop[];
  coverToday: { agentId: number; name: string; status: string } | null;
  history: PublicRouteAssignment[];
  pendingChange: PendingStopChange | null;
  collectingToday: boolean;
}

export interface RouteInput {
  name?: string;
  code?: string;
  area?: string | null;
  weekdays?: number[];
}

export interface AgentRoutes {
  agentId: number;
  current: (PublicRouteRow & { since: string })[];
  coveringToday: {
    routeId: number;
    routeName: string;
    routeCode: string;
  } | null;
  history: PublicRouteAssignment[];
  total: number;
}

/**
 * One agent in the route editor's picker. Only what picking needs: no NIC, phone, address,
 * bank details or login id.
 */
export interface RouteEditorAgent {
  agentId: number;
  /** 'EMP-0012' */
  employeeId: string;
  name: string;
  /** the active routes he is the primary agent of, today or from tomorrow */
  routes: {
    id: number;
    code: string;
    name: string;
    /** 0 = Sunday … 6 = Saturday */
    weekdays: number[];
    /** he takes the route over from a later day */
    startsLater: boolean;
  }[];
}

const label = (r: RouteEntity) => r.name ?? `Route ${r.id}`;

/**
 * Factories manage their own collection routes (Routes-Addendum): details, collection days,
 * stops (via `RouteStopChangeService`) and the primary agent (via `RouteAssignmentService`).
 * Every lookup is by `{ id, factoryId }`: another factory's route is simply not found.
 * Routes are archived, never deleted.
 */
@Injectable()
export class RoutesService {
  constructor(
    @InjectRepository(RouteEntity)
    private readonly routes: Repository<RouteEntity>,
    @InjectRepository(EstateEntity)
    private readonly estates: Repository<EstateEntity>,
    @InjectRepository(EstateOwnerEntity)
    private readonly owners: Repository<EstateOwnerEntity>,
    @InjectRepository(RouteAssignmentEntity)
    private readonly assignments: Repository<RouteAssignmentEntity>,
    @InjectRepository(RouteScheduleWeekdayEntity)
    private readonly weekdays: Repository<RouteScheduleWeekdayEntity>,
    @InjectRepository(FertilizerRequestEntity)
    private readonly fertilizer: Repository<FertilizerRequestEntity>,
    @InjectRepository(CollectionRecordEntity)
    private readonly records: Repository<CollectionRecordEntity>,
    @InjectRepository(RoutePendingStopChangeEntity)
    private readonly pending: Repository<RoutePendingStopChangeEntity>,
    private readonly schedule: RouteScheduleService,
    private readonly load: RouteLoadService,
    private readonly directory: AgentDirectoryService,
    private readonly assigner: RouteAssignmentService,
    private readonly stops: RouteStopChangeService,
    private readonly audit: AuditService,
  ) {}

  /* ── Reads ─────────────────────────────────────────────────────── */

  async list(
    actor: RoutesActor,
    filters: {
      status?: 'active' | 'archived';
      agentId?: number;
      weekday?: number;
    } = {},
    now: Date = new Date(),
  ): Promise<PublicRouteRow[]> {
    const factoryId = actorFactoryId(actor);
    await this.stops.applyDue(now, factoryId);
    const rows = await this.routes.find({ where: { factoryId } });
    const out = await this.toRows(rows, localDate(now));
    return out
      .filter((r) => !filters.status || r.status === filters.status)
      .filter(
        (r) =>
          filters.agentId === undefined ||
          r.agent?.agentId === filters.agentId ||
          r.nextAgent?.agentId === filters.agentId,
      )
      .filter(
        (r) =>
          filters.weekday === undefined || r.weekdays.includes(filters.weekday),
      )
      .sort(
        (a, b) =>
          (a.status === b.status ? 0 : a.status === 'active' ? -1 : 1) ||
          a.code.localeCompare(b.code, undefined, { numeric: true }),
      );
  }

  async detail(
    actor: RoutesActor,
    routeId: number,
    now: Date = new Date(),
  ): Promise<PublicRouteDetail> {
    const factoryId = actorFactoryId(actor);
    await this.stops.applyDue(now, factoryId);
    const route = await this.factoryRoute(factoryId, routeId);
    const today = localDate(now);
    const [row] = await this.toRows([route], today);
    const onRoute = (await this.estates.find({ where: { routeId } })).sort(
      (a, b) => (a.routeStopOrder ?? 0) - (b.routeStopOrder ?? 0),
    );
    const ownerIds = [...new Set(onRoute.map((e) => e.ownerId))];
    const owners = ownerIds.length
      ? await this.owners.find({ where: { id: In(ownerIds) } })
      : [];
    const ownerName = new Map(owners.map((o) => [o.id, o.name]));
    const rows = await this.assignments.find({ where: { routeId } });
    const cover = rows.find(
      (a) =>
        a.type === 'COVER' &&
        (a.status === 'ACTIVE' || a.status === 'PENDING') &&
        windowIncludes(a, today),
    );
    const names = await this.directory.names();
    return {
      ...row,
      createdAt: route.createdAt.toISOString(),
      stops: onRoute.map((e) => ({
        estateId: e.id,
        estateNo: formatEstateId(e.id),
        name: e.name,
        ownerName: ownerName.get(e.ownerId) ?? null,
        location: e.location,
        lat: e.lat !== null ? Number(e.lat) : null,
        lng: e.lng !== null ? Number(e.lng) : null,
        stopOrder: e.routeStopOrder ?? 0,
        selfDelivery: e.selfDelivery,
      })),
      coverToday: cover
        ? {
            agentId: cover.agentId,
            name: names.get(cover.agentId) ?? `Agent ${cover.agentId}`,
            status: cover.status,
          }
        : null,
      history: await this.toAssignments(rows, [route]),
      pendingChange: await this.stops.pendingFor(actor, routeId),
      collectingToday: await this.load.hasCollectionStarted(routeId, today),
    };
  }

  /**
   * One agent's routes for the employee profile: the primary routes he holds now (or from
   * tomorrow), today's cover, and every assignment he has had on this factory's routes, newest
   * first. History is read from `route_assignments` and never rewritten.
   */
  async agentRoutes(
    actor: RoutesActor,
    hrEmployeeId: number,
    page: { page?: number; pageSize?: number } = {},
    now: Date = new Date(),
  ): Promise<AgentRoutes | null> {
    const factoryId = actorFactoryId(actor);
    // another factory's agent is "not found", like any other record of that factory
    const agent = (await this.directory.all()).find(
      (a) => a.hrEmployeeId === hrEmployeeId && a.factoryId === factoryId,
    );
    if (!agent) return null;
    const today = localDate(now);
    const routes = await this.routes.find({ where: { factoryId } });
    const byId = new Map(routes.map((r) => [r.id, r]));
    const mine = (
      await this.assignments.find({ where: { agentId: agent.agentId } })
    ).filter((a) => byId.has(a.routeId));
    const primaries = mine.filter(
      (a) =>
        a.type === 'PERMANENT' &&
        a.status === 'ACTIVE' &&
        (a.validTo === null || a.validTo >= today),
    );
    const rows = await this.toRows(
      [...new Set(primaries.map((a) => a.routeId))].map((id) => byId.get(id)!),
      today,
    );
    const cover = mine.find(
      (a) =>
        a.type === 'COVER' && a.status === 'ACTIVE' && windowIncludes(a, today),
    );
    const heldIds = [...new Set(mine.map((a) => a.routeId))];
    const [routeRows, removals] = await Promise.all([
      heldIds.length
        ? this.assignments.find({ where: { routeId: In(heldIds) } })
        : Promise.resolve([]),
      this.audit.forRecords(
        heldIds.map((id) => `/routes/${id}`),
        UNASSIGNED_ACTION,
      ),
    ]);
    const names = await this.directory.names();
    const nameOf = (id: number) => names.get(id) ?? `Agent ${id}`;
    const ends = removals.map(removalOf);
    const history = (await this.toAssignments(mine, routes))
      .map((h) => ({
        ...h,
        endedBy: howEnded(
          mine.find((a) => a.id === h.id)!,
          routeRows.filter((a) => a.routeId === h.routeId),
          ends,
          nameOf,
        ),
      }))
      .sort((a, b) => b.validFrom.localeCompare(a.validFrom) || b.id - a.id);
    const size = Math.min(Math.max(page.pageSize ?? 20, 1), 100);
    const start = (Math.max(page.page ?? 1, 1) - 1) * size;
    return {
      agentId: agent.agentId,
      current: rows.map((r) => ({
        ...r,
        since:
          primaries
            .filter((a) => a.routeId === r.id)
            .map((a) => a.validFrom)
            .sort()[0] ?? today,
      })),
      coveringToday: cover
        ? {
            routeId: cover.routeId,
            routeName: label(byId.get(cover.routeId)!),
            routeCode: byId.get(cover.routeId)!.code,
          }
        : null,
      history: history.slice(start, start + size),
      total: history.length,
    };
  }

  /**
   * The route editor's agent picker: the factory's Active Tea Collecting Agents, each with the
   * active routes he holds and their days, so a weekday clash shows before anything is saved.
   */
  async agents(
    actor: RoutesActor,
    now: Date = new Date(),
  ): Promise<RouteEditorAgent[]> {
    const factoryId = actorFactoryId(actor);
    await this.stops.applyDue(now, factoryId);
    const agents = (await this.directory.all()).filter(
      (a) => a.factoryId === factoryId,
    );
    const active = (await this.routes.find({ where: { factoryId } })).filter(
      (r) => r.status === 'active',
    );
    const rows = await this.toRows(active, localDate(now));
    return agents
      .map((a) => ({
        agentId: a.agentId,
        employeeId: a.employeeId,
        name: a.name,
        routes: rows
          .filter(
            (r) =>
              r.agent?.agentId === a.agentId ||
              r.nextAgent?.agentId === a.agentId,
          )
          .map((r) => ({
            id: r.id,
            code: r.code,
            name: r.name,
            weekdays: r.weekdays,
            startsLater: r.agent?.agentId !== a.agentId,
          })),
      }))
      .sort((x, y) => x.name.localeCompare(y.name));
  }

  /** The route's change history: every Routes audit entry that links to it, newest first. */
  async changes(
    actor: RoutesActor,
    routeId: number,
  ): Promise<PublicAuditEntry[]> {
    const route = await this.factoryRoute(actorFactoryId(actor), routeId);
    return this.audit.forRecord(`/routes/${route.id}`);
  }

  /* ── Writes ────────────────────────────────────────────────────── */

  async create(
    actor: RoutesActor,
    input: RouteInput,
    now: Date = new Date(),
  ): Promise<PublicRouteDetail> {
    const factoryId = actorFactoryId(actor);
    const name = this.cleanName(input.name);
    const days = this.cleanWeekdays(input.weekdays ?? []);
    const code = input.code?.trim()
      ? await this.freeCode(factoryId, this.cleanCode(input.code))
      : await this.suggestCode(factoryId);
    const route = await this.routes.save(
      this.routes.create({
        factoryId,
        name,
        code,
        area: input.area?.trim() || null,
        status: 'active',
        createdByUserId: actor.sub,
        createdAt: now,
        archivedAt: null,
      }),
    );
    if (days.length > 0) {
      await this.weekdays.save(
        days.map((weekday) =>
          this.weekdays.create({ routeId: route.id, weekday }),
        ),
      );
    }
    await this.audit.record(actor, {
      action: 'Created route',
      module: 'Routes',
      record: `${route.code} ${label(route)}`,
      recordHref: `/routes/${route.id}`,
      after: { code, name, area: route.area, weekdays: days },
    });
    return this.detail(actor, route.id, now);
  }

  async update(
    actor: RoutesActor,
    routeId: number,
    input: RouteInput,
    now: Date = new Date(),
  ): Promise<PublicRouteDetail> {
    const factoryId = actorFactoryId(actor);
    const route = await this.factoryRoute(factoryId, routeId);
    if (route.status === 'archived') {
      throw new ConflictException(
        `${label(route)} is archived. Restore it before editing it.`,
      );
    }
    const before = {
      code: route.code,
      name: route.name,
      area: route.area,
      weekdays: (await this.schedule.scheduleOf(route.id)).weekdays,
    };
    if (input.weekdays !== undefined) {
      const days = this.cleanWeekdays(input.weekdays);
      if (days.join() !== before.weekdays.join()) {
        // the schedule's own guard: never take today off once collecting, no agent clash
        await this.schedule.setWeekdays(route.id, days, actor, now);
      }
    }
    if (input.code !== undefined) {
      const code = this.cleanCode(input.code);
      if (code !== route.code)
        route.code = await this.freeCode(factoryId, code, route.id);
    }
    if (input.area !== undefined) route.area = input.area?.trim() || null;
    const renamed =
      input.name !== undefined && this.cleanName(input.name) !== route.name;
    if (renamed) route.name = this.cleanName(input.name);
    await this.routes.save(route);
    if (renamed) {
      // estates carry their route's name for the lists that show it; history keeps its own copy
      for (const e of await this.estates.find({ where: { routeId } })) {
        e.routeName = route.name;
        await this.estates.save(e);
      }
    }
    const after = {
      code: route.code,
      name: route.name,
      area: route.area,
      weekdays: (await this.schedule.scheduleOf(route.id)).weekdays,
    };
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      await this.audit.record(actor, {
        action: 'Edited route',
        module: 'Routes',
        record: `${route.code} ${label(route)}`,
        recordHref: `/routes/${route.id}`,
        before,
        after,
      });
    }
    return this.detail(actor, route.id, now);
  }

  /**
   * Archive: refused while estates, undelivered fertilizer, today's collection, waiting
   * collections or a scheduled stop change still need the route. Its primary agent is released.
   */
  async archive(
    actor: RoutesActor,
    routeId: number,
    reason: string,
    now: Date = new Date(),
  ): Promise<PublicRouteDetail> {
    const factoryId = actorFactoryId(actor);
    const route = await this.factoryRoute(factoryId, routeId);
    if (route.status === 'archived') {
      throw new ConflictException(`${label(route)} is already archived.`);
    }
    if (!reason?.trim()) {
      throw new BadRequestException('Give a reason for archiving the route.');
    }
    await this.stops.applyDue(now, factoryId);
    const today = localDate(now);
    const blockers = archiveBlockers({
      estates: (await this.estates.find({ where: { routeId } })).length,
      openFertilizer: (
        await this.fertilizer.find({ where: { routeId } })
      ).filter(
        (q) =>
          factorySees(q) &&
          (CANCELLABLE.includes(q.status) || WITH_AGENT.includes(q.status)),
      ).length,
      collectingToday: await this.load.hasCollectionStarted(routeId, today),
      waitingCollections: (
        await this.records.find({ where: { routeId } })
      ).filter(
        (r) =>
          r.collectionDate >= today &&
          ['submitted', 'approved', 'agent_assigned'].includes(r.status),
      ).length,
      pendingStopChange:
        (await this.pending.find({ where: { routeId, status: 'pending' } }))
          .length > 0,
    });
    if (blockers.length > 0) {
      throw new ConflictException({
        code: 'ROUTE_ARCHIVE_BLOCKED',
        message: `${label(route)} can't be archived yet.`,
        blockers,
      });
    }
    await this.assigner.endPrimary(
      route,
      actor,
      {
        reason: 'Route archived',
        module: 'Routes',
        recordHref: `/routes/${route.id}`,
      },
      now,
    );
    route.status = 'archived';
    route.archivedAt = now;
    await this.routes.save(route);
    await this.audit.record(actor, {
      action: 'Archived route',
      module: 'Routes',
      record: `${route.code} ${label(route)}`,
      recordHref: `/routes/${route.id}`,
      before: { status: 'active' },
      after: { status: 'archived' },
      reason: reason.trim(),
    });
    return this.detail(actor, route.id, now);
  }

  async restore(
    actor: RoutesActor,
    routeId: number,
    now: Date = new Date(),
  ): Promise<PublicRouteDetail> {
    const factoryId = actorFactoryId(actor);
    const route = await this.factoryRoute(factoryId, routeId);
    if (route.status !== 'archived') {
      throw new ConflictException(`${label(route)} is not archived.`);
    }
    route.status = 'active';
    route.archivedAt = null;
    await this.routes.save(route);
    await this.audit.record(actor, {
      action: 'Restored route',
      module: 'Routes',
      record: `${route.code} ${label(route)}`,
      recordHref: `/routes/${route.id}`,
      before: { status: 'archived' },
      after: { status: 'active' },
    });
    return this.detail(actor, route.id, now);
  }

  /** The route's primary agent, from today (or from tomorrow once collecting has started). */
  async assignAgent(
    actor: RoutesActor,
    routeId: number,
    input: { agentId: number; reason?: string },
    now: Date = new Date(),
  ): Promise<PublicRouteDetail> {
    const factoryId = actorFactoryId(actor);
    const route = await this.factoryRoute(factoryId, routeId);
    if (route.status === 'archived') {
      throw new ConflictException(`${label(route)} is archived.`);
    }
    const target = await this.factoryAgent(factoryId, input.agentId);
    const replacing = (
      await this.assignments.find({ where: { routeId } })
    ).some(
      (a) =>
        a.type === 'PERMANENT' &&
        a.status === 'ACTIVE' &&
        (a.validTo === null || a.validTo >= localDate(now)) &&
        a.agentId !== target.agentId,
    );
    if (replacing && !input.reason?.trim()) {
      throw new BadRequestException(
        'Give a reason for replacing the route’s agent.',
      );
    }
    await this.assigner.assignPrimary(
      route,
      target,
      actor,
      {
        whenStarted: 'tomorrow',
        reason: input.reason,
        module: 'Routes',
        recordHref: `/routes/${route.id}`,
      },
      now,
    );
    return this.detail(actor, route.id, now);
  }

  async unassignAgent(
    actor: RoutesActor,
    routeId: number,
    reason: string,
    now: Date = new Date(),
  ): Promise<PublicRouteDetail> {
    const factoryId = actorFactoryId(actor);
    const route = await this.factoryRoute(factoryId, routeId);
    if (!reason?.trim()) {
      throw new BadRequestException(
        'Give a reason for removing the route’s agent.',
      );
    }
    const from = await this.assigner.endPrimary(
      route,
      actor,
      {
        reason: reason.trim(),
        module: 'Routes',
        recordHref: `/routes/${route.id}`,
      },
      now,
    );
    if (from === null) {
      throw new ConflictException(`${label(route)} has no agent to remove.`);
    }
    return this.detail(actor, route.id, now);
  }

  /* ── internals ─────────────────────────────────────────────────── */

  private async toRows(
    routes: RouteEntity[],
    today: string,
  ): Promise<PublicRouteRow[]> {
    if (routes.length === 0) return [];
    const ids = routes.map((r) => r.id);
    const [estates, assignments, schedules, pending, agents] =
      await Promise.all([
        this.estates.find({ where: { routeId: In(ids) } }),
        this.assignments.find({ where: { routeId: In(ids) } }),
        this.schedule.allSchedules(),
        this.pending.find({ where: { status: 'pending' } }),
        this.directory.all(),
      ]);
    const agentOf = new Map(agents.map((a) => [a.agentId, a]));
    const tomorrow = new Date(`${today}T00:00:00Z`);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    const next = tomorrow.toISOString().slice(0, 10);
    const primaryOn = (routeId: number, date: string) =>
      assignments.find(
        (a) =>
          a.routeId === routeId &&
          a.type === 'PERMANENT' &&
          a.status === 'ACTIVE' &&
          windowIncludes(a, date),
      );
    const toAgent = (
      a: RouteAssignmentEntity | undefined,
    ): PublicRouteAgent | null => {
      if (!a) return null;
      const info = agentOf.get(a.agentId);
      return {
        agentId: a.agentId,
        employeeId: info?.employeeId ?? '',
        name: info?.name ?? `Agent ${a.agentId}`,
        since: a.validFrom,
        startsLater: a.validFrom > today,
      };
    };
    return routes.map((r) => {
      const now = primaryOn(r.id, today);
      const later = primaryOn(r.id, next);
      return {
        id: r.id,
        code: r.code,
        name: label(r),
        area: r.area,
        status: r.status,
        weekdays: [...(schedules.get(r.id)?.weekdays ?? [])].sort(
          (a, b) => a - b,
        ),
        estateCount: estates.filter((e) => e.routeId === r.id).length,
        agent: toAgent(now),
        nextAgent: later && later.id !== now?.id ? toAgent(later) : null,
        pendingChangeDate:
          pending.find((p) => p.routeId === r.id)?.effectiveDate ?? null,
        archivedAt: r.archivedAt ? r.archivedAt.toISOString() : null,
      };
    });
  }

  private async toAssignments(
    rows: RouteAssignmentEntity[],
    routes: RouteEntity[],
  ): Promise<PublicRouteAssignment[]> {
    const byId = new Map(routes.map((r) => [r.id, r]));
    const agents = new Map(
      (await this.directory.all()).map((a) => [a.agentId, a]),
    );
    const names = await this.directory.names();
    return rows
      .filter((a) => byId.has(a.routeId))
      .map((a) => ({
        id: a.id,
        routeId: a.routeId,
        routeCode: byId.get(a.routeId)!.code,
        routeName: label(byId.get(a.routeId)!),
        type: a.type,
        status: a.status,
        agentId: a.agentId,
        agentName:
          agents.get(a.agentId)?.name ??
          names.get(a.agentId) ??
          `Agent ${a.agentId}`,
        employeeId: agents.get(a.agentId)?.employeeId ?? null,
        validFrom: a.validFrom,
        validTo: a.validTo,
        createdBy: a.createdBy,
        reason: a.reason,
      }))
      .sort((a, b) => b.validFrom.localeCompare(a.validFrom) || b.id - a.id);
  }

  private async factoryRoute(
    factoryId: number,
    id: number,
  ): Promise<RouteEntity> {
    const route = await this.routes.findOne({ where: { id, factoryId } });
    if (!route) throw new NotFoundException(`No route ${id}.`);
    return route;
  }

  private async factoryAgent(
    factoryId: number,
    agentId: number,
  ): Promise<AgentInfo> {
    const agent = await this.directory.byId(agentId);
    if (!agent || agent.factoryId !== factoryId) {
      throw new NotFoundException(`No collection agent ${agentId}.`);
    }
    return agent;
  }

  private cleanName(name: string | undefined): string {
    const n = (name ?? '').trim();
    if (!n) throw new BadRequestException('Give the route a name.');
    if (n.length > 100) {
      throw new BadRequestException('A route name is at most 100 characters.');
    }
    return n;
  }

  private cleanCode(code: string): string {
    const c = normaliseRouteCode(code);
    if (!ROUTE_CODE_PATTERN.test(c)) {
      throw new BadRequestException(
        'A route code is 1–20 letters, digits or dashes.',
      );
    }
    return c;
  }

  private cleanWeekdays(days: number[]): number[] {
    const out = [...new Set(days.map(Number))].sort((a, b) => a - b);
    if (out.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
      throw new BadRequestException('Weekdays must be whole numbers 0–6.');
    }
    return out;
  }

  /** The code if it's free in the factory; refused when another route uses it. */
  private async freeCode(
    factoryId: number,
    code: string,
    exceptId?: number,
  ): Promise<string> {
    const taken = await this.routes.findOne({ where: { factoryId, code } });
    if (taken && taken.id !== exceptId) {
      throw new ConflictException(
        `Code ${code} is already used by ${label(taken)}.`,
      );
    }
    return code;
  }

  /** The next free "R<n>" of the factory (`nextRouteCode`); the route's name plays no part. */
  private async suggestCode(factoryId: number): Promise<string> {
    const routes = await this.routes.find({ where: { factoryId } });
    return nextRouteCode(routes.map((r) => r.code));
  }

  /** What the New route form prefills in its Code field. Read-only. */
  async nextCode(actor: RoutesActor): Promise<{ code: string }> {
    return { code: await this.suggestCode(actorFactoryId(actor)) };
  }
}
