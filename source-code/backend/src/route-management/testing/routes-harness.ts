import type { Repository } from 'typeorm';
import type { AuditService } from '../../audit/audit.service';
import { CollectionRecordEntity } from '../../collections/collection-record.entity';
import type { RouteAssignmentEntity } from '../../dispatch/route-assignment.entity';
import type { RouteScheduleWeekdayEntity } from '../../dispatch/route-schedule.entity';
import { FakeRepository } from '../../dispatch/testing/fake-repository';
import { buildHarness, NOW } from '../../dispatch/testing/harness';
import {
  EstateMembershipEntity,
  type MembershipStatus,
} from '../../estates/estate-membership.entity';
import type { EstateOwnerEntity } from '../../estates/estate-owner.entity';
import { EstateEntity } from '../../estates/estate.entity';
import { RouteEntity } from '../../estates/route.entity';
import { FertilizerDeliveryEntity } from '../../fertilizer/fertilizer-delivery.entity';
import { FertilizerRequestEntity } from '../../fertilizer/fertilizer-request.entity';
import type { DbRequestStatus } from '../../fertilizer/fertilizer-map';
import { RoutePendingStopChangeEntity } from '../route-pending-stop-change.entity';
import {
  RouteStopChangeService,
  type RoutesActor,
} from '../route-stop-change.service';
import { RoutesService } from '../routes.service';
import { routeRow } from './route-row';

/**
 * Stands in for an EntityManager: repositories by entity, transactions run inline. With
 * `rollbackOnThrow`, a transaction that throws puts every repository back as it was, like a
 * real one, so a test can prove that a set of writes is all-or-nothing.
 */
export class FakeManager {
  rollbackOnThrow = false;

  constructor(private readonly repos: Map<unknown, unknown>) {}

  getRepository(entity: unknown): unknown {
    const repo = this.repos.get(entity);
    if (!repo) throw new Error(`no fake repository for ${String(entity)}`);
    return repo;
  }

  async transaction<T>(fn: (m: FakeManager) => Promise<T>): Promise<T> {
    if (!this.rollbackOnThrow) return fn(this);
    // rows are saved by mutating the stored objects, so keep each object and a copy of it
    const saved = [...this.repos.values()].map((repo) => {
      const rows = (repo as { rows: Record<string, unknown>[] }).rows;
      return { rows, items: rows.map((ref) => ({ ref, copy: { ...ref } })) };
    });
    try {
      return await fn(this);
    } catch (e) {
      for (const { rows, items } of saved) {
        for (const { ref, copy } of items) {
          for (const k of Object.keys(ref)) delete ref[k];
          Object.assign(ref, copy);
        }
        rows.splice(0, rows.length, ...items.map((i) => i.ref));
      }
      throw e;
    }
  }
}

export const manager: RoutesActor = {
  name: 'R. Silva',
  role: 'Manager',
  sub: 502,
  factoryId: 1,
};

/**
 * The dispatch harness (agents 1–5, routes 1–4 of factory 1, every route daily, "now" Friday
 * 2026-10-09 09:30) plus the Routes services over the same fakes. Route 9 belongs to factory 2.
 */
export function buildRoutesHarness() {
  const h = buildHarness();
  h.routes.seed(routeRow({ id: 9, factoryId: 2, name: 'Other Factory Route' }));
  const owners = new FakeRepository<EstateOwnerEntity>();
  const links = new FakeRepository<EstateMembershipEntity>();
  const pending = new FakeRepository<RoutePendingStopChangeEntity>();
  const fake = new FakeManager(
    new Map<unknown, unknown>([
      [EstateEntity, h.estates],
      [RouteEntity, h.routes],
      [EstateMembershipEntity, links],
      [CollectionRecordEntity, h.records],
      [FertilizerRequestEntity, h.fertRequests],
      [FertilizerDeliveryEntity, h.fertDeliveries],
      [RoutePendingStopChangeEntity, pending],
    ]),
  );
  const cast = <T>(r: unknown) => r as Repository<T & object>;
  const assigner = h.assigner;
  const stops = new RouteStopChangeService(
    { manager: fake } as unknown as Repository<RoutePendingStopChangeEntity>,
    h.load,
    h.schedule,
    h.audit as unknown as AuditService,
  );
  const routes = new RoutesService(
    cast<RouteEntity>(h.routes),
    cast<EstateEntity>(h.estates),
    cast<EstateOwnerEntity>(owners),
    cast<RouteAssignmentEntity>(h.assignments),
    cast<RouteScheduleWeekdayEntity>(h.weekdayRows),
    cast<FertilizerRequestEntity>(h.fertRequests),
    cast<CollectionRecordEntity>(h.records),
    cast<RoutePendingStopChangeEntity>(pending),
    h.schedule,
    h.load,
    h.directory,
    assigner,
    stops,
    h.audit as unknown as AuditService,
  );

  let reqSeq = 0;
  const r = {
    ...h,
    owners,
    links,
    pending,
    assigner,
    stops,
    service: routes,
    /** the fake EntityManager the stop changes run their transactions on */
    tx: fake,

    /** An estate of factory 1: on `routeId` at stop `order`, with an approved link by default. */
    estate(
      id: number,
      routeId: number | null,
      order: number | null,
      opts: { link?: MembershipStatus | null; name?: string } = {},
    ): EstateEntity {
      const route = routeId
        ? h.routes.rows.find((x) => x.id === routeId)
        : null;
      const row = {
        id,
        ownerId: 1,
        managerId: null,
        name: opts.name ?? `Estate ${id}`,
        areaAcres: '1.00',
        location: 'Kandy',
        address: null,
        routeId,
        routeName: route?.name ?? null,
        routeStopOrder: order,
        selfDelivery: false,
        status: 'active',
        ytdDeliveriesKg: '0',
        bankName: null,
        bankBranch: null,
        bankAccount: null,
        paymentMethod: 'bank',
        lastUpdatedBy: null,
        lastUpdatedOn: null,
        registeredOn: '2026-01-01',
        lat: null,
        lng: null,
        createdAt: NOW,
      } as unknown as EstateEntity;
      h.estates.seed(row);
      const link = opts.link === undefined ? 'approved' : opts.link;
      if (link) {
        links.seed({
          estateId: id,
          factoryId: 1,
          status: link,
          routeId: link === 'approved' || link === 'suspended' ? routeId : null,
        } as EstateMembershipEntity);
      }
      return row;
    },
    /** Estates `ids` on `routeId` at stops 1..n. */
    onRoute(routeId: number, ids: number[]) {
      return ids.map((id, i) => r.estate(id, routeId, i + 1));
    },
    order(routeId: number): number[] {
      return h.estates.rows
        .filter((e) => e.routeId === routeId)
        .sort((a, b) => (a.routeStopOrder ?? 0) - (b.routeStopOrder ?? 0))
        .map((e) => e.id);
    },
    fertilizer(estateId: number, routeId: number, status: DbRequestStatus) {
      const req = {
        id: ++reqSeq,
        estateId,
        routeId,
        status,
      } as FertilizerRequestEntity;
      h.fertRequests.seed(req);
      return req;
    },
    delivery(
      requestId: number,
      estateId: number,
      routeId: number,
      scheduledDate: string,
      extra: Partial<FertilizerDeliveryEntity> = {},
    ) {
      const d = {
        requestId,
        estateId,
        routeId,
        scheduledDate,
        pickupAgentId: null,
        handoverAt: null,
        outcome: null,
        cancelledAt: null,
        ...extra,
      } as FertilizerDeliveryEntity;
      h.fertDeliveries.seed(d);
      return d;
    },
  };
  return r;
}
