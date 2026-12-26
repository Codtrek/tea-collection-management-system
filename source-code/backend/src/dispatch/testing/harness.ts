import { EmployeeAttendanceEntity } from '../../employees/employee-attendance.entity';
import { AgentAttendanceLink } from '../agent-attendance-link.service';
import type { ConfigService } from '@nestjs/config';
import type { Repository } from 'typeorm';
import type { AuditService } from '../../audit/audit.service';
import type { CollectionRecordEntity } from '../../collections/collection-record.entity';
import type { EstateEntity } from '../../estates/estate.entity';
import type { EstateMembershipEntity } from '../../estates/estate-membership.entity';
import type { RouteEntity } from '../../estates/route.entity';
import type { EmployeeEntity } from '../../employees/employee.entity';
import { AGENT_JOB_ROLE } from '../../employees/employee-roles';
import type { User } from '../../users/user.entity';
import type { Factory } from '../../users/factory.entity';
import type { AgentDayStatusEntity } from '../agent-day-status.entity';
import { AgentDirectoryService } from '../agent-directory.service';
import type { AgentLocationPingEntity } from '../agent-location-ping.entity';
import { AgentSelfService } from '../agent-self.service';
import { AgentTaskHooks } from '../agent-task-hooks.service';
import { CandidateRankingService } from '../candidate-ranking.service';
import type { CollectionAgentEntity } from '../collection-agent.entity';
import type { DevicePushTokenEntity } from '../device-push-token.entity';
import type { DispatchNotifier } from '../dispatch-notifier.service';
import type { DispatchSettingsService } from '../dispatch-settings.service';
import { DispatchService } from '../dispatch.service';
import { PositionCacheService } from '../position-cache.service';
import type {
  AssignmentStatus,
  AssignmentType,
  RouteAssignmentEntity,
} from '../route-assignment.entity';
import { RouteAssignmentService } from '../route-assignment.service';
import { RouteLoadService } from '../route-load.service';
import type { RouteNeighbourEntity } from '../route-neighbour.entity';
import { RouteResolverService } from '../route-resolver.service';
import type {
  RouteScheduleOverrideEntity,
  RouteScheduleWeekdayEntity,
} from '../route-schedule.entity';
import { RouteScheduleService } from '../route-schedule.service';
import { FakeRepository } from './fake-repository';
import { DayStopsService } from '../day-stops.service';
import type { FertilizerDeliveryEntity } from '../../fertilizer/fertilizer-delivery.entity';
import type { FertilizerRequestEntity } from '../../fertilizer/fertilizer-request.entity';
import { routeRow } from '../../route-management/testing/route-row';

/** "Now" for dispatch specs: 09:30 on 2026-10-09 (a Friday) in Sri Lanka (04:00Z). */
export const NOW = new Date('2026-10-09T04:00:00.000Z');
export const TODAY = '2026-10-09';
export const minutesAfter = (d: Date, m: number) =>
  new Date(d.getTime() + m * 60_000);

export const officer = {
  name: 'S. Fernando',
  role: 'Officer' as const,
  sub: 100,
  // the officer's factory (the dispatch controller sets it from the session)
  factoryId: 1,
};

/**
 * The whole dispatch object graph over in-memory fakes. Agents 1–5 (userIds 11–15);
 * routes 1–4. No permanent assignments are seeded — each spec declares what it needs.
 */
export function buildHarness() {
  const assignments = new FakeRepository<RouteAssignmentEntity>();
  const dayStatus = new FakeRepository<AgentDayStatusEntity>(null);
  const pings = new FakeRepository<AgentLocationPingEntity>();
  const tokens = new FakeRepository<DevicePushTokenEntity>(null);
  const routes = new FakeRepository<RouteEntity>();
  const estates = new FakeRepository<EstateEntity>();
  const records = new FakeRepository<CollectionRecordEntity>();
  const fertDeliveries = new FakeRepository<FertilizerDeliveryEntity>();
  const fertRequests = new FakeRepository<FertilizerRequestEntity>();
  const neighbours = new FakeRepository<RouteNeighbourEntity>(null);
  const agentRows = new FakeRepository<CollectionAgentEntity>();
  const employeeRows = new FakeRepository<EmployeeEntity>();
  const userRows = new FakeRepository<User>();
  const factoryRows = new FakeRepository<Factory>();
  const weekdayRows = new FakeRepository<RouteScheduleWeekdayEntity>(null);
  const overrideRows = new FakeRepository<RouteScheduleOverrideEntity>();
  const attendanceRows = new FakeRepository<EmployeeAttendanceEntity>();
  // estate ↔ factory links (`estate_factory_memberships`): who may look up an estate's agent
  const estateLinks = new FakeRepository<EstateMembershipEntity>();

  [1, 2, 3, 4].forEach((id) =>
    routes.seed(routeRow({ id, factoryId: 1, name: `Route ${id}` })),
  );
  factoryRows.seed({ id: 1, name: 'Kotmale MPT Factory' } as Factory);
  // Every route runs daily unless a spec sets a pattern (what the migration backfills).
  [1, 2, 3, 4].forEach((routeId) =>
    [0, 1, 2, 3, 4, 5, 6].forEach((weekday) =>
      weekdayRows.seed({ routeId, weekday }),
    ),
  );
  const names = [
    'R. Senanayake',
    'W. Gunaratne',
    'K. Weerasinghe',
    'N. Perera',
    'D. Silva',
  ];
  names.forEach((name, i) => {
    const id = i + 1;
    // An agent IS an employee (Active, agent job title) with a login; the agent row links to it.
    employeeRows.seed({
      id,
      userId: 10 + id,
      name,
      role: AGENT_JOB_ROLE,
      status: 'Active',
    } as EmployeeEntity);
    userRows.seed({
      id: 10 + id,
      status: 'active',
      must_change_password: false,
    } as User);
    agentRows.seed({
      id,
      employeeId: id,
      factoryId: 1,
      hrEmployeeId: id,
      isAvailable: true,
    });
  });

  const cast = <T>(r: unknown) => r as Repository<T & object>;
  const directory = new AgentDirectoryService(
    cast<CollectionAgentEntity>(agentRows),
    cast<EmployeeEntity>(employeeRows),
    cast<User>(userRows),
  );
  const resolver = new RouteResolverService(
    cast<RouteAssignmentEntity>(assignments),
  );
  const load = new RouteLoadService(cast<CollectionRecordEntity>(records));
  const notifier = {
    notifyAgent: jest.fn().mockResolvedValue(undefined),
    notifyUser: jest.fn(),
  };
  const record = jest
    .fn<Promise<void>, [unknown, Record<string, unknown>]>()
    .mockResolvedValue(undefined);
  const audit = {
    record,
    /** the entries recorded so far, as AuditService.forRecords reads them back (newest first) */
    forRecords: jest.fn((hrefs: string[], action: string) =>
      Promise.resolve(
        record.mock.calls
          .map(([, entry]) => entry)
          .filter(
            (e) =>
              e.action === action && hrefs.includes(e.recordHref as string),
          )
          .reverse(),
      ),
    ),
  };
  const schedule = new RouteScheduleService(
    cast<RouteScheduleWeekdayEntity>(weekdayRows),
    cast<RouteScheduleOverrideEntity>(overrideRows),
    cast<RouteEntity>(routes),
    cast<RouteAssignmentEntity>(assignments),
    load,
    directory,
    notifier as unknown as DispatchNotifier,
    audit as unknown as AuditService,
  );

  const ranking = new CandidateRankingService(
    cast<RouteAssignmentEntity>(assignments),
    cast<AgentDayStatusEntity>(dayStatus),
    cast<RouteNeighbourEntity>(neighbours),
    cast<RouteEntity>(routes),
    directory,
    load,
    schedule,
  );
  const cache = new PositionCacheService({
    get: () => undefined,
  } as unknown as ConfigService);
  const settings = {
    factoryLocation: jest.fn().mockResolvedValue(null),
    get: jest.fn().mockResolvedValue({
      coverRequestTimeoutMin: 15,
      shiftStartTime: '06:00',
    }),
  };

  const hooks = new AgentTaskHooks();
  const attendanceLink = new AgentAttendanceLink(
    cast<EmployeeAttendanceEntity>(attendanceRows),
    cast<AgentDayStatusEntity>(dayStatus),
    cast<CollectionAgentEntity>(agentRows),
  );
  const assigner = new RouteAssignmentService(
    cast<RouteAssignmentEntity>(assignments),
    cast<AgentDayStatusEntity>(dayStatus),
    cast<RouteEntity>(routes),
    resolver,
    ranking,
    load,
    schedule,
    notifier as unknown as DispatchNotifier,
    audit as unknown as AuditService,
    settings as unknown as DispatchSettingsService,
  );
  const dispatch = new DispatchService(
    cast<RouteAssignmentEntity>(assignments),
    cast<AgentDayStatusEntity>(dayStatus),
    cast<AgentLocationPingEntity>(pings),
    cast<RouteEntity>(routes),
    cast<EstateEntity>(estates),
    resolver,
    load,
    ranking,
    directory,
    cache,
    new DayStopsService(
      cast<CollectionRecordEntity>(records),
      cast<FertilizerDeliveryEntity>(fertDeliveries),
      cast<FertilizerRequestEntity>(fertRequests),
      cast<EstateEntity>(estates),
    ),
    notifier as unknown as DispatchNotifier,
    settings as unknown as DispatchSettingsService,
    audit as unknown as AuditService,
    schedule,
    attendanceLink,
    assigner,
    cast<EstateMembershipEntity>(estateLinks),
  );
  const self = new AgentSelfService(
    cast<RouteAssignmentEntity>(assignments),
    cast<AgentDayStatusEntity>(dayStatus),
    cast<AgentLocationPingEntity>(pings),
    cast<DevicePushTokenEntity>(tokens),
    cast<CollectionRecordEntity>(records),
    cast<RouteEntity>(routes),
    directory,
    dispatch,
    resolver,
    load,
    cache,
    notifier as unknown as DispatchNotifier,
    audit as unknown as AuditService,
    schedule,
    hooks,
    cast<EstateEntity>(estates),
    cast<Factory>(factoryRows),
  );

  let recSeq = 0;
  const h = {
    employeeRows,
    userRows,
    factoryRows,
    agentRows,
    assignments,
    dayStatus,
    attendanceRows,
    pings,
    routes,
    estates,
    estateLinks,
    records,
    fertDeliveries,
    fertRequests,
    neighbours,
    tokens,
    directory,
    resolver,
    load,
    ranking,
    cache,
    notifier,
    audit,
    settings,
    dispatch,
    assigner,
    self,
    schedule,
    hooks,
    weekdayRows,
    overrideRows,

    /** Replace a route's weekly pattern directly (0 = Sunday … 6 = Saturday). */
    pattern(routeId: number, weekdays: number[]) {
      for (const r of weekdayRows.rows.filter((x) => x.routeId === routeId)) {
        weekdayRows.rows.splice(weekdayRows.rows.indexOf(r), 1);
      }
      weekdays.forEach((weekday) => weekdayRows.seed({ routeId, weekday }));
    },

    permanent(
      routeId: number,
      agentId: number,
      extra: Partial<RouteAssignmentEntity> = {},
    ) {
      return h.assign('PERMANENT', 'ACTIVE', routeId, agentId, {
        validFrom: '2026-01-01',
        validTo: null,
        ...extra,
      });
    },
    cover(
      routeId: number,
      agentId: number,
      status: AssignmentStatus,
      extra: Partial<RouteAssignmentEntity> = {},
    ) {
      return h.assign('COVER', status, routeId, agentId, {
        validFrom: TODAY,
        validTo: TODAY,
        ...extra,
      });
    },
    assign(
      type: AssignmentType,
      status: AssignmentStatus,
      routeId: number,
      agentId: number,
      extra: Partial<RouteAssignmentEntity> = {},
    ) {
      const row = {
        routeId,
        // an assignment is its route's factory's (the (route_id, factory_id) FK)
        factoryId: routes.rows.find((r) => r.id === routeId)?.factoryId ?? 1,
        agentId,
        type,
        status,
        validFrom: TODAY,
        validTo: null,
        createdBy: 'test',
        acceptedAt: null,
        respondedAt: null,
        expiresAt: null,
        reason: null,
        coversAssignmentId: null,
        stopScope: null,
        createdAt: NOW,
        ...extra,
      } as RouteAssignmentEntity;
      void assignments.save(row);
      return row;
    },
    neighbour(a: number, b: number) {
      neighbours.seed(
        { routeId: a, neighbourRouteId: b },
        { routeId: b, neighbourRouteId: a },
      );
    },
    /** A delivery row for load/stop maths. kg is the ESTATE weight. */
    record(o: {
      routeId: number;
      agentId?: number | null;
      kg: number;
      date?: string;
      status?: CollectionRecordEntity['status'];
      estateId?: number | null;
    }) {
      const row = {
        id: `R-${++recSeq}`,
        estateId: o.estateId ?? null,
        estateRef: null,
        // one estate per record (a day's stop is one estate; same-name records would merge)
        estateName: `Estate ${recSeq}`,
        routeId: o.routeId,
        routeName: `Route ${o.routeId}`,
        weightKg: String(o.kg),
        gradeLines: [],
        status: o.status ?? 'collected',
        collectionDate: o.date ?? TODAY,
        agentId: o.agentId ?? null,
        agentName: 'x',
        photos: [],
        timeline: [],
        provisional: null,
        mismatch: null,
        gradedAt: null,
        lockedAt: null,
        finalizedAt: null,
        settlementId: null,
        lastUpdatedBy: null,
        lastUpdatedOn: null,
        createdAt: NOW,
      } as CollectionRecordEntity;
      void records.save(row);
      return row;
    },
    absent(agentId: number, day = TODAY) {
      void dayStatus.save({
        agentId,
        day,
        status: 'ABSENT',
        source: 'officer',
        reason: null,
        markedBy: 'x',
        shiftStartedAt: null,
        shiftEndedAt: null,
      });
    },
    shift(
      agentId: number,
      start: Date | null,
      end: Date | null = null,
      day = TODAY,
    ) {
      void dayStatus.save({
        agentId,
        day,
        status: 'AVAILABLE',
        source: null,
        reason: null,
        markedBy: null,
        shiftStartedAt: start,
        shiftEndedAt: end,
      });
    },
    /** Patch the agent's EMPLOYEE record (status / job title) — what decides dispatch membership. */
    setEmployee(agentId: number, patch: Partial<EmployeeEntity>) {
      Object.assign(employeeRows.rows.find((r) => r.id === agentId)!, patch);
    },
    /** Patch the agent's login (suspended / must change password). */
    setLogin(agentId: number, patch: Partial<User>) {
      Object.assign(userRows.rows.find((r) => r.id === 10 + agentId)!, patch);
    },
    /** What registering a new Tea Collecting Agent leaves behind: employee + login + agent link. */
    registerAgent(id: number, name: string) {
      employeeRows.seed({
        id,
        userId: 10 + id,
        name,
        role: AGENT_JOB_ROLE,
        status: 'Active',
      } as EmployeeEntity);
      userRows.seed({
        id: 10 + id,
        status: 'active',
        must_change_password: true,
      } as User);
      agentRows.seed({
        id,
        employeeId: id,
        factoryId: 1,
        hrEmployeeId: id,
        isAvailable: true,
      });
    },
    setAvailable(agentId: number, isAvailable: boolean) {
      const row = agentRows.rows.find((r) => r.id === agentId)!;
      row.isAvailable = isAvailable;
    },
    /** userId for an agent id, as the mobile JWT `sub` would carry */
    uid: (agentId: number) => 10 + agentId,
  };
  return h;
}
