import { randomUUID } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { type EntityManager, In, Repository } from 'typeorm';
import { AuditService, SYSTEM_ACTOR } from '../audit/audit.service';
import type { AppRole } from '../auth/role-map';
import { actorFactoryId } from '../auth/session-check';
import { CollectionRecordEntity } from '../collections/collection-record.entity';
import { localDate } from '../dispatch/dispatch-map';
import { RouteLoadService } from '../dispatch/route-load.service';
import { RouteScheduleService } from '../dispatch/route-schedule.service';
import { EstateMembershipEntity } from '../estates/estate-membership.entity';
import { formatEstateId } from '../estates/estate-map';
import { EstateEntity } from '../estates/estate.entity';
import { RouteEntity } from '../estates/route.entity';
import { FertilizerDeliveryEntity } from '../fertilizer/fertilizer-delivery.entity';
import { formatRequestId } from '../fertilizer/fertilizer-map';
import { FertilizerRequestEntity } from '../fertilizer/fertilizer-request.entity';
import { whatMovesWith, withAgentRefusal } from './estate-move';
import { RoutePendingStopChangeEntity } from './route-pending-stop-change.entity';
import {
  effectiveDate,
  planStops,
  stopsWithout,
  type StopEstate,
} from './route-rules';

export interface RoutesActor {
  name: string;
  role: AppRole;
  sub: number;
  factoryId?: number;
}

export interface StopChangeInput {
  /** The route's whole stop list, in visiting order. */
  estateIds: number[];
  /** The user has seen "Currently on Route X. Move it here?" and said yes. */
  confirmMoves?: boolean;
  /** Needed when an estate moves from another route. */
  reason?: string;
}

export interface StopChangeResult {
  routeId: number;
  /** false: collection has started on one of the routes today, so it waits for `effectiveDate`. */
  applied: boolean;
  effectiveDate: string;
  added: number;
  moved: {
    estateId: number;
    name: string;
    fromRouteId: number;
    fromRouteName: string;
  }[];
  removed: number;
  reordered: boolean;
}

/** What the editor's "Move it here?" confirmation shows (read-only; see `previewMoves`). */
export interface MovePreview {
  routeId: number;
  /** the first day on the new route: today, or tomorrow once collection has started */
  effectiveDate: string;
  /** the new route's first collection day from `effectiveDate` (holidays and overrides counted) */
  ownerNextCollectionDay: string | null;
  estates: {
    estateId: number;
    estateNo: string;
    name: string;
    fromRoute: { id: number; code: string; name: string };
    records: { recordId: string; date: string; status: string }[];
    fertilizerRequests: {
      requestId: string;
      item: string;
      qtyKg: number;
      status: string;
    }[];
    deliveries: {
      deliveryId: number;
      requestId: string;
      item: string;
      qtyKg: number;
      scheduledDate: string;
      newDate: string;
    }[];
    /** set when fertilizer is with an agent: the move would be refused with this text */
    blocked: string | null;
  }[];
}

export interface PendingStopChange {
  routeId: number;
  effectiveDate: string;
  estateIds: number[];
  reason: string | null;
  createdBy: string;
  createdAt: string;
  /** Other routes the same change touches (an estate moving from them). */
  otherRouteIds: number[];
}

/** Above any real stop number: phase 1 of a renumber parks stops here (see `applyLists`). */
const PARK = 100_000;

const label = (r: RouteEntity) => r.name ?? `Route ${r.id}`;

type Lists = Map<number, number[]>;

/**
 * Changes which estates a route visits and in what order (Routes-Addendum §4). Add, move and
 * reorder are one call with the route's whole list. An estate is on one route: taking it from
 * another route needs the user's yes and a reason. While someone has collected on one of the
 * routes today, the change is stored and applied tomorrow (`applyDue`), so today's stops never
 * change under an agent.
 */
@Injectable()
export class RouteStopChangeService {
  private readonly db: EntityManager;

  private readonly logger = new Logger(RouteStopChangeService.name);

  constructor(
    @InjectRepository(RoutePendingStopChangeEntity)
    pending: Repository<RoutePendingStopChangeEntity>,
    private readonly load: RouteLoadService,
    private readonly schedule: RouteScheduleService,
    private readonly audit: AuditService,
  ) {
    this.db = pending.manager;
  }

  async setStops(
    actor: RoutesActor,
    routeId: number,
    input: StopChangeInput,
    now: Date = new Date(),
  ): Promise<StopChangeResult> {
    const factoryId = actorFactoryId(actor);
    const m = this.db;
    const route = await this.factoryRoute(m, factoryId, routeId);
    if (route.status === 'archived') {
      throw new ConflictException(
        `${label(route)} is archived. Restore it before changing its stops.`,
      );
    }
    const ids = input.estateIds.map(Number);
    if (ids.some((id) => !Number.isInteger(id) || id <= 0)) {
      throw new BadRequestException('The stop list holds an unknown estate.');
    }
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException(
        'An estate appears twice in the stop list.',
      );
    }

    const estates = await this.estatesFor(m, route.id, ids);
    const known = new Map(estates.map((e) => [e.id, e]));
    const missing = ids.find((id) => !known.has(id));
    if (missing !== undefined) {
      throw new NotFoundException(`No estate ${formatEstateId(missing)}.`);
    }
    const routes = await this.routesById(m, factoryId);
    await this.assertOwnSuppliers(m, factoryId, routes, estates);

    const plan = planStops(route.id, ids, estates.map(toStop));
    await this.assertRemovable(m, factoryId, plan.removed);
    if (plan.moved.length > 0) {
      if (!input.confirmMoves) {
        const first = plan.moved[0];
        throw new ConflictException({
          code: 'ESTATE_ON_OTHER_ROUTE',
          message:
            plan.moved.length === 1
              ? `Currently on ${first.routeName ?? routes.get(first.routeId!)?.name ?? `Route ${first.routeId}`}. Move it here?`
              : `${plan.moved.length} estates are on other routes. Move them here?`,
          estates: plan.moved.map((e) => ({
            estateId: e.id,
            name: e.name,
            routeId: e.routeId,
            routeName: routes.get(e.routeId!)?.name ?? e.routeName,
          })),
        });
      }
      if (!input.reason?.trim()) {
        throw new BadRequestException(
          'Give a reason for moving an estate to another route.',
        );
      }
      await this.assertNothingWithAgent(m, plan.moved);
    }

    const today = localDate(now);
    const touched = [route.id, ...new Set(plan.moved.map((e) => e.routeId!))];
    await this.assertNoPending(m, touched, routes);
    const lists: Lists = new Map([[route.id, plan.stops]]);
    const leaving = new Set(plan.moved.map((e) => e.id));
    for (const source of touched.slice(1)) {
      const onSource = await m
        .getRepository(EstateEntity)
        .find({ where: { routeId: source } });
      lists.set(source, stopsWithout(onSource, leaving));
    }

    const result: StopChangeResult = {
      routeId: route.id,
      applied: true,
      effectiveDate: today,
      added: plan.added.length,
      moved: plan.moved.map((e) => ({
        estateId: e.id,
        name: e.name,
        fromRouteId: e.routeId!,
        fromRouteName: label(routes.get(e.routeId!)!),
      })),
      removed: plan.removed.length,
      reordered: plan.reordered,
    };
    if (
      plan.added.length + plan.moved.length + plan.removed.length === 0 &&
      !plan.reordered
    ) {
      return result;
    }

    let started = false;
    for (const id of touched) {
      if (await this.load.hasCollectionStarted(id, today)) started = true;
    }
    const from = effectiveDate(today, started);
    const reason = input.reason?.trim() || null;
    if (started) {
      const group = randomUUID();
      const repo = m.getRepository(RoutePendingStopChangeEntity);
      for (const [id, estateIds] of lists) {
        await repo.save(
          repo.create({
            factoryId,
            changeGroup: group,
            routeId: id,
            estateIds,
            effectiveDate: from,
            reason,
            createdByUserId: actor.sub,
            createdByName: actor.name,
            createdAt: now,
            status: 'pending',
            resolvedAt: null,
            cancelNote: null,
          }),
        );
      }
      for (const id of touched) {
        await this.audit.record(actor, {
          action: 'Scheduled route stop change',
          module: 'Routes',
          record: label(routes.get(id)!),
          recordHref: `/routes/${id}`,
          details: `Collection has started today, so it applies from ${from}.`,
          after: { stops: await this.names(m, lists.get(id)!) },
          reason: reason ?? undefined,
        });
      }
      return { ...result, applied: false, effectiveDate: from };
    }

    await this.applyLists(lists, {
      factoryId,
      effective: from,
      reason,
      actor,
      routes,
    });
    return result;
  }

  /**
   * What would follow each estate in `estateIds` that is now on another of the factory's
   * routes, if it moved to `routeId`. The same function decides it as the real move
   * (`whatMovesWith`). Reads only: nothing is written and nothing is audited.
   */
  async previewMoves(
    actor: RoutesActor,
    routeId: number,
    estateIds: number[],
    now: Date = new Date(),
  ): Promise<MovePreview> {
    const factoryId = actorFactoryId(actor);
    const m = this.db;
    const route = await this.factoryRoute(m, factoryId, routeId);
    if (route.status === 'archived') {
      throw new ConflictException(
        `${label(route)} is archived. Restore it before changing its stops.`,
      );
    }
    const ids = [...new Set(estateIds.map(Number))];
    if (ids.some((id) => !Number.isInteger(id) || id <= 0)) {
      throw new BadRequestException('The list holds an unknown estate.');
    }
    const estates = ids.length
      ? await m.getRepository(EstateEntity).find({ where: { id: In(ids) } })
      : [];
    const missing = ids.find((id) => !estates.some((e) => e.id === id));
    if (missing !== undefined) {
      throw new NotFoundException(`No estate ${formatEstateId(missing)}.`);
    }
    const routes = await this.routesById(m, factoryId);
    await this.assertOwnSuppliers(m, factoryId, routes, estates);

    const moving = ids
      .map((id) => estates.find((e) => e.id === id)!)
      .filter((e) => e.routeId !== null && e.routeId !== route.id);
    const today = localDate(now);
    let started = false;
    for (const id of [route.id, ...new Set(moving.map((e) => e.routeId!))]) {
      if (await this.load.hasCollectionStarted(id, today)) started = true;
    }
    const effective = effectiveDate(today, started);

    const out: MovePreview['estates'] = [];
    for (const e of moving) {
      const from = routes.get(e.routeId!)!;
      const plan = await whatMovesWith(m, this.schedule, {
        estateId: e.id,
        factoryId,
        fromRouteId: from.id,
        toRouteId: route.id,
        effective,
      });
      const requestIds = [
        ...new Set([
          ...plan.requests.map((q) => q.id),
          ...plan.deliveries.map((d) => d.row.requestId),
        ]),
      ];
      const requests = requestIds.length
        ? await m
            .getRepository(FertilizerRequestEntity)
            .find({ where: { id: In(requestIds) } })
        : [];
      const req = new Map(requests.map((q) => [q.id, q]));
      const qty = (q: FertilizerRequestEntity | undefined) =>
        Number(q?.approvedQtyKg ?? q?.quantityKg ?? 0);
      const reqNo = (id: number) => {
        const q = req.get(id);
        return q?.createdAt ? formatRequestId(id, q.createdAt) : `#${id}`;
      };
      out.push({
        estateId: e.id,
        estateNo: formatEstateId(e.id),
        name: e.name,
        fromRoute: { id: from.id, code: from.code, name: label(from) },
        records: plan.records
          .map((r) => ({
            recordId: r.id,
            date: r.collectionDate,
            status: r.status,
          }))
          .sort((a, b) => a.date.localeCompare(b.date)),
        fertilizerRequests: plan.requests.map((q) => ({
          requestId: reqNo(q.id),
          item: req.get(q.id)?.item ?? q.item,
          qtyKg: qty(req.get(q.id) ?? q),
          status: q.status,
        })),
        deliveries: plan.deliveries.map(({ row, newDate }) => ({
          deliveryId: row.id,
          requestId: reqNo(row.requestId),
          item: req.get(row.requestId)?.item ?? 'Fertilizer',
          qtyKg: qty(req.get(row.requestId)),
          scheduledDate: row.scheduledDate,
          newDate,
        })),
        blocked: await withAgentRefusal(m, [toStop(e)]),
      });
    }
    return {
      routeId: route.id,
      effectiveDate: effective,
      ownerNextCollectionDay: (await this.schedule.isScheduled(
        route.id,
        effective,
      ))
        ? effective
        : await this.schedule.nextCollectionDay(route.id, effective),
      estates: out,
    };
  }

  /** The stop change waiting on a route, if any. */
  async pendingFor(
    actor: RoutesActor,
    routeId: number,
  ): Promise<PendingStopChange | null> {
    const factoryId = actorFactoryId(actor);
    const repo = this.db.getRepository(RoutePendingStopChangeEntity);
    const row = await repo.findOne({
      where: { factoryId, routeId, status: 'pending' },
    });
    if (!row) return null;
    const group = await repo.find({
      where: { changeGroup: row.changeGroup, status: 'pending' },
    });
    return {
      routeId: row.routeId,
      effectiveDate: row.effectiveDate,
      estateIds: row.estateIds.map(Number),
      reason: row.reason,
      createdBy: row.createdByName,
      createdAt: row.createdAt.toISOString(),
      otherRouteIds: group
        .map((g) => g.routeId)
        .filter((id) => id !== row.routeId),
    };
  }

  /** Cancel the change waiting on a route (and the other routes it touches). */
  async cancelPending(
    actor: RoutesActor,
    routeId: number,
    now: Date = new Date(),
  ): Promise<void> {
    const factoryId = actorFactoryId(actor);
    const route = await this.factoryRoute(this.db, factoryId, routeId);
    const repo = this.db.getRepository(RoutePendingStopChangeEntity);
    const row = await repo.findOne({
      where: { factoryId, routeId, status: 'pending' },
    });
    if (!row) {
      throw new NotFoundException(
        `No stop change is scheduled for ${label(route)}.`,
      );
    }
    await this.closeGroup(
      row.changeGroup,
      'cancelled',
      'Cancelled by ' + actor.name,
      now,
    );
    await this.audit.record(actor, {
      action: 'Cancelled scheduled route stop change',
      module: 'Routes',
      record: label(route),
      recordHref: `/routes/${route.id}`,
      details: `It was to apply from ${row.effectiveDate}.`,
    });
  }

  /**
   * Apply every stored change that is due (minute cron, and before a routes read or write).
   * Each group is checked again first: if an estate it moves has since changed route, or
   * fertilizer for it is now with an agent, the group is cancelled and the audit log says why.
   * A routes request passes its factory and applies only that factory's changes. The cron
   * passes none and applies every factory's, one group at a time: a group that fails is logged
   * with its factory and the others still run.
   */
  async applyDue(now: Date = new Date(), factoryId?: number): Promise<number> {
    const today = localDate(now);
    const repo = this.db.getRepository(RoutePendingStopChangeEntity);
    const due = (
      await repo.find({
        where:
          factoryId === undefined
            ? { status: 'pending' }
            : { status: 'pending', factoryId },
      })
    ).filter((r) => r.effectiveDate <= today);
    const groups = [...new Set(due.map((r) => r.changeGroup))];
    let applied = 0;
    for (const group of groups) {
      const rows = due.filter((r) => r.changeGroup === group);
      if (factoryId !== undefined) {
        applied += await this.applyGroup(group, rows, today, now);
        continue;
      }
      try {
        applied += await this.applyGroup(group, rows, today, now);
      } catch (err) {
        this.logger.warn(
          `Route stop change for factory #${rows[0].factoryId} failed: ${(err as Error).message}`,
        );
      }
    }
    return applied;
  }

  /** One due group: cancelled if it is stale (0), else applied (1). */
  private async applyGroup(
    group: string,
    rows: RoutePendingStopChangeEntity[],
    today: string,
    now: Date,
  ): Promise<number> {
    const first = rows[0];
    const routes = await this.routesById(this.db, first.factoryId);
    const lists: Lists = new Map(
      rows.map((r) => [r.routeId, r.estateIds.map(Number)]),
    );
    const problem = await this.staleReason(
      this.db,
      first.factoryId,
      lists,
      routes,
    );
    const recordOf = (r: RoutePendingStopChangeEntity) => ({
      record: label(routes.get(r.routeId)!),
      recordHref: `/routes/${r.routeId}`,
    });
    if (problem) {
      await this.closeGroup(group, 'cancelled', problem, now);
      for (const r of rows) {
        await this.audit.record(SYSTEM_ACTOR, {
          action: 'Cancelled scheduled route stop change',
          module: 'Routes',
          ...recordOf(r),
          details: problem,
        });
      }
      return 0;
    }
    await this.applyLists(lists, {
      factoryId: first.factoryId,
      effective: today,
      reason: first.reason,
      actor: SYSTEM_ACTOR,
      routes,
      scheduledBy: `${first.createdByName} on ${localDate(first.createdAt)}`,
    });
    await this.closeGroup(group, 'applied', null, now);
    return 1;
  }

  /* ── internals ─────────────────────────────────────────────────── */

  /**
   * Write the routes' new stop lists in one transaction. Renumbers in two steps (park every
   * touched stop above any real number, then set 1..n) so the unique stop index never trips.
   * Estates on a route but in no list leave it. A moved estate takes with it: its factory link,
   * its uncollected collections from `effective` on, and fertilizer not yet handed over (whose
   * delivery date moves to the new route's next collection day when needed).
   */
  private async applyLists(
    lists: Lists,
    ctx: {
      factoryId: number;
      effective: string;
      reason: string | null;
      actor: RoutesActor | typeof SYSTEM_ACTOR;
      routes: Map<number, RouteEntity>;
      scheduledBy?: string;
    },
  ): Promise<void> {
    const routeIds = [...lists.keys()];
    const audits: Parameters<AuditService['record']>[1][] = [];
    const movedOut: { estate: EstateEntity; from: number; to: number }[] = [];
    await this.db.transaction(async (m) => {
      const estatesRepo = m.getRepository(EstateEntity);
      const listed = [...lists.values()].flat();
      const onRoutes = await estatesRepo.find({
        where: { routeId: In(routeIds) },
      });
      const extra = listed.length
        ? await estatesRepo.find({ where: { id: In(listed) } })
        : [];
      const all = new Map<number, EstateEntity>();
      for (const e of [...onRoutes, ...extra]) all.set(e.id, e);
      const before = new Map(
        [...all.values()].map((e) => [
          e.id,
          { routeId: e.routeId, order: e.routeStopOrder },
        ]),
      );
      const beforeNames = new Map(
        routeIds.map((id) => [
          id,
          onRoutes
            .filter((e) => e.routeId === id)
            .sort((a, b) => (a.routeStopOrder ?? 0) - (b.routeStopOrder ?? 0))
            .map((e) => e.name),
        ]),
      );

      // phase 1: park every touched stop; drop the ones no list keeps
      let park = PARK;
      const keep = new Set(listed);
      for (const e of all.values()) {
        if (keep.has(e.id)) continue;
        if (!routeIds.includes(e.routeId ?? -1)) continue;
        e.routeId = null;
        e.routeName = null;
        e.routeStopOrder = null;
        await estatesRepo.save(e);
      }
      for (const [routeId, ids] of lists) {
        const route = ctx.routes.get(routeId)!;
        for (const id of ids) {
          const e = all.get(id)!;
          e.routeId = routeId;
          e.routeName = route.name;
          e.routeStopOrder = ++park;
          await estatesRepo.save(e);
        }
      }
      // phase 2: 1..n
      for (const ids of lists.values()) {
        for (const [i, id] of ids.entries()) {
          const e = all.get(id)!;
          e.routeStopOrder = i + 1;
          await estatesRepo.save(e);
        }
      }

      for (const e of all.values()) {
        const was = before.get(e.id)!;
        if (
          was.routeId !== null &&
          e.routeId !== null &&
          was.routeId !== e.routeId
        ) {
          movedOut.push({ estate: e, from: was.routeId, to: e.routeId });
          await this.followEstate(
            m,
            ctx.factoryId,
            e,
            was.routeId,
            ctx.effective,
            ctx.routes,
          );
        }
      }

      for (const [routeId, ids] of lists) {
        const after = ids.map((id) => all.get(id)!.name);
        const was = beforeNames.get(routeId) ?? [];
        if (after.join('\n') === was.join('\n')) continue;
        audits.push({
          action: 'Changed route stops',
          module: 'Routes',
          record: label(ctx.routes.get(routeId)!),
          recordHref: `/routes/${routeId}`,
          details: ctx.scheduledBy
            ? `Scheduled by ${ctx.scheduledBy}`
            : undefined,
          before: { stops: was },
          after: { stops: after },
          reason: ctx.reason ?? undefined,
        });
      }
    });
    for (const { estate, from, to } of movedOut) {
      await this.audit.record(ctx.actor, {
        action: 'Moved estate to another route',
        module: 'Routes',
        record: `${formatEstateId(estate.id)} ${estate.name}`,
        recordHref: `/routes/${to}`,
        details: `${label(ctx.routes.get(from)!)} → ${label(ctx.routes.get(to)!)}`,
        before: { routeId: from },
        after: { routeId: to },
        reason: ctx.reason ?? undefined,
      });
    }
    for (const a of audits) await this.audit.record(ctx.actor, a);
  }

  /** Write what `whatMovesWith` says follows a moved estate (the preview shows the same list). */
  private async followEstate(
    m: EntityManager,
    factoryId: number,
    estate: EstateEntity,
    from: number,
    effective: string,
    routes: Map<number, RouteEntity>,
  ): Promise<void> {
    const to = estate.routeId!;
    const toName = label(routes.get(to)!);
    const plan = await whatMovesWith(m, this.schedule, {
      estateId: estate.id,
      factoryId,
      fromRouteId: from,
      toRouteId: to,
      effective,
    });
    for (const l of plan.links) {
      l.routeId = to;
      await m.getRepository(EstateMembershipEntity).save(l);
    }
    for (const r of plan.records) {
      r.routeId = to;
      r.routeName = toName;
      await m.getRepository(CollectionRecordEntity).save(r);
    }
    for (const q of plan.requests) {
      q.routeId = to;
      await m.getRepository(FertilizerRequestEntity).save(q);
    }
    for (const { row, newDate } of plan.deliveries) {
      row.routeId = to;
      row.scheduledDate = newDate;
      await m.getRepository(FertilizerDeliveryEntity).save(row);
    }
  }

  /** Why a stored change can no longer be applied as made, or null. */
  private async staleReason(
    m: EntityManager,
    factoryId: number,
    lists: Lists,
    routes: Map<number, RouteEntity>,
  ): Promise<string | null> {
    const routeIds = new Set(lists.keys());
    for (const id of routeIds) {
      const r = routes.get(id);
      if (!r) return 'A route in the change no longer exists.';
      if (r.status === 'archived') return `${label(r)} was archived.`;
    }
    const listed = [...lists.values()].flat();
    const estates = listed.length
      ? await m.getRepository(EstateEntity).find({ where: { id: In(listed) } })
      : [];
    for (const e of estates) {
      if (e.routeId !== null && !routeIds.has(e.routeId)) {
        return `${e.name} moved to ${e.routeName ?? `route ${e.routeId}`} after the change was made.`;
      }
    }
    if (estates.length !== listed.length) {
      return 'An estate in the change no longer exists.';
    }
    const target = new Map<number, number>();
    for (const [routeId, ids] of lists)
      for (const id of ids) target.set(id, routeId);
    const moving = estates.filter(
      (e) => e.routeId !== null && e.routeId !== target.get(e.id),
    );
    try {
      await this.assertNothingWithAgent(m, moving.map(toStop));
    } catch (e) {
      return e instanceof ConflictException ? e.message : 'A check failed.';
    }
    const onRoutes = await m
      .getRepository(EstateEntity)
      .find({ where: { routeId: In([...routeIds]) } });
    const leaving = onRoutes.filter((e) => !target.has(e.id));
    try {
      await this.assertRemovable(m, factoryId, leaving.map(toStop));
    } catch (e) {
      return e instanceof BadRequestException ? e.message : 'A check failed.';
    }
    return null;
  }

  private async closeGroup(
    group: string,
    status: 'applied' | 'cancelled',
    note: string | null,
    now: Date,
  ): Promise<void> {
    const repo = this.db.getRepository(RoutePendingStopChangeEntity);
    for (const r of await repo.find({
      where: { changeGroup: group, status: 'pending' },
    })) {
      r.status = status;
      r.resolvedAt = now;
      r.cancelNote = note;
      await repo.save(r);
    }
  }

  private async factoryRoute(
    m: EntityManager,
    factoryId: number,
    routeId: number,
  ): Promise<RouteEntity> {
    const route = await m
      .getRepository(RouteEntity)
      .findOne({ where: { id: routeId, factoryId } });
    if (!route) throw new NotFoundException(`No route ${routeId}.`);
    return route;
  }

  private async routesById(
    m: EntityManager,
    factoryId: number,
  ): Promise<Map<number, RouteEntity>> {
    const rows = await m
      .getRepository(RouteEntity)
      .find({ where: { factoryId } });
    return new Map(rows.map((r) => [r.id, r]));
  }

  /** The estates in the new list plus every estate on the route now. */
  private async estatesFor(
    m: EntityManager,
    routeId: number,
    ids: number[],
  ): Promise<EstateEntity[]> {
    const repo = m.getRepository(EstateEntity);
    const listed = ids.length
      ? await repo.find({ where: { id: In(ids) } })
      : [];
    const onRoute = await repo.find({ where: { routeId } });
    const all = new Map<number, EstateEntity>();
    for (const e of [...listed, ...onRoute]) all.set(e.id, e);
    return [...all.values()];
  }

  /** An estate can go on a route only if it already is on one of this factory's routes or supplies it. */
  private async assertOwnSuppliers(
    m: EntityManager,
    factoryId: number,
    routes: Map<number, RouteEntity>,
    estates: EstateEntity[],
  ): Promise<void> {
    const elsewhere = estates.filter(
      (e) => e.routeId === null || !routes.has(e.routeId),
    );
    if (elsewhere.length === 0) return;
    const links = await m.getRepository(EstateMembershipEntity).find({
      where: { factoryId, estateId: In(elsewhere.map((e) => e.id)) },
    });
    for (const e of elsewhere) {
      const supplies = links.some(
        (l) =>
          l.estateId === e.id &&
          (l.status === 'approved' || l.status === 'suspended'),
      );
      if (e.routeId !== null || !supplies) {
        throw new NotFoundException(
          `${formatEstateId(e.id)} is not one of your factory's suppliers.`,
        );
      }
    }
  }

  /** An approved supplier always has a route: it can be moved, never just taken off. */
  private async assertRemovable(
    m: EntityManager,
    factoryId: number,
    removed: StopEstate[],
  ): Promise<void> {
    if (removed.length === 0) return;
    const links = await m.getRepository(EstateMembershipEntity).find({
      where: { factoryId, estateId: In(removed.map((e) => e.id)) },
    });
    for (const e of removed) {
      if (
        links.some(
          (l) =>
            l.estateId === e.id &&
            (l.status === 'approved' || l.status === 'suspended'),
        )
      ) {
        throw new BadRequestException(
          `${e.name} is a supplier of this factory, so it stays on a route. Move it to another route instead.`,
        );
      }
    }
  }

  /** Fertilizer already with an agent travels on the old route's run: no move until it's done. */
  private async assertNothingWithAgent(
    m: EntityManager,
    moving: StopEstate[],
  ): Promise<void> {
    const refusal = await withAgentRefusal(m, moving);
    if (refusal) throw new ConflictException(refusal);
  }

  private async assertNoPending(
    m: EntityManager,
    routeIds: number[],
    routes: Map<number, RouteEntity>,
  ): Promise<void> {
    const rows = await m.getRepository(RoutePendingStopChangeEntity).find({
      where: { routeId: In(routeIds), status: 'pending' },
    });
    if (rows.length > 0) {
      const r = routes.get(rows[0].routeId)!;
      throw new ConflictException(
        `A change to ${label(r)} is already scheduled for ${rows[0].effectiveDate}. Cancel it first.`,
      );
    }
  }

  private async names(m: EntityManager, ids: number[]): Promise<string[]> {
    if (ids.length === 0) return [];
    const rows = await m
      .getRepository(EstateEntity)
      .find({ where: { id: In(ids) } });
    const byId = new Map(rows.map((e) => [e.id, e.name]));
    return ids.map((id) => byId.get(id) ?? formatEstateId(id));
  }
}

function toStop(e: EstateEntity): StopEstate {
  return {
    id: e.id,
    name: e.name,
    routeId: e.routeId,
    routeName: e.routeName,
    routeStopOrder: e.routeStopOrder,
  };
}
