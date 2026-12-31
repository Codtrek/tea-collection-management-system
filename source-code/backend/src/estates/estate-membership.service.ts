import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { type EntityManager, In, QueryFailedError, Repository } from 'typeorm';
import { readFactorySetting } from '../admin/factory-settings';
import { AuditService } from '../audit/audit.service';
import { actorFactoryId } from '../auth/session-check';
import type { AppRole } from '../auth/role-map';
import { NotificationEntity } from '../dispatch/notification.entity';
import { Factory } from '../users/factory.entity';
import {
  EstateMembershipEntity,
  type MembershipStatus,
} from './estate-membership.entity';
import { formatEstateId, type OwnerPaymentMethod } from './estate-map';
import { EstateOwnerEntity } from './estate-owner.entity';
import { EstateEntity } from './estate.entity';
import {
  formatDay,
  MEMBERSHIP_SETTING_KEY,
  nextSupplierNo,
  normaliseSupplierNo,
  reapplyDate,
  readReapplyWaitDays,
  requestRefusal,
  STATUS_LABELS,
  waitingUntil,
} from './membership-rules';
import { RouteEntity } from './route.entity';
import { nextStopOrder } from '../route-management/route-stops';

/** A portal user deciding for their factory (the factory comes from the session check). */
export interface MembershipActor {
  name: string;
  role: AppRole;
  sub: number;
  factoryId?: number;
}

/** What the owner's app shows for one link. */
export interface OwnerMembership {
  id: number;
  estateId: number;
  estateName: string;
  factoryId: number;
  factoryName: string;
  status: MembershipStatus;
  statusLabel: string;
  /** the rejection reason */
  reason: string | null;
  /** when a rejected estate may ask again (ISO), while the wait is still running */
  reapplyAfter: string | null;
  routeName: string | null;
  supplierNo: string | null;
  requestedAt: string;
  decidedAt: string | null;
}

/** One row of the portal's "Membership requests" queue. */
export interface MembershipRequestRow {
  id: number;
  estateId: string;
  estateName: string;
  ownerName: string;
  ownerPhone: string;
  location: string;
  /** the estate's address as registered (owner-added estates: the same text as location) */
  address: string | null;
  areaAcres: number | null;
  /** map pin; owner-added estates usually have none */
  lat: number | null;
  lng: number | null;
  /** the estate's registration date (YYYY-MM-DD) */
  registeredOn: string | null;
  status: MembershipStatus;
  statusLabel: string;
  requestedAt: string;
  decidedAt: string | null;
  decidedByName: string | null;
  reason: string | null;
  reapplyAfter: string | null;
  /** a rejected link still inside its waiting period (the approver may allow an early request) */
  waiting: boolean;
  routeId: number | null;
  routeName: string | null;
  supplierNo: string | null;
  payoutMethod: OwnerPaymentMethod | null;
  /** bank payout needs the estate's bank details; settlements flag them when missing */
  hasBankDetails: boolean;
}

export interface MembershipRequestDetail extends MembershipRequestRow {
  /** the same estate's earlier links with THIS factory only (never another factory's) */
  history: MembershipRequestRow[];
}

export interface ApprovalOptions {
  routes: { id: number; name: string }[];
  nextSupplierNo: string;
  /** days a rejected estate waits before it can ask again (system setting) */
  reapplyWaitDays: number;
}

export interface ApproveInput {
  routeId: number;
  supplierNo: string;
  payoutMethod: OwnerPaymentMethod;
}

const UNIQUE_VIOLATION = '23505';

/**
 * Multi-Factory-Addendum §4: owners ask per estate; the factory's Officer or Manager decides.
 * Every portal read and write is filtered by the actor's own factory: another factory's request
 * answers 404, so its existence is never confirmed.
 */
@Injectable()
export class EstateMembershipService {
  constructor(
    @InjectRepository(EstateMembershipEntity)
    private readonly memberships: Repository<EstateMembershipEntity>,
    private readonly audit: AuditService,
  ) {}

  private get db(): EntityManager {
    return this.memberships.manager;
  }

  // ── Owner app ────────────────────────────────────────────────────────

  async listForOwner(
    userId: number,
    now = new Date(),
  ): Promise<OwnerMembership[]> {
    const m = this.db;
    const estates = await this.ownedEstates(m, userId);
    if (estates.length === 0) return [];
    const links = await m.getRepository(EstateMembershipEntity).find({
      where: { estateId: In(estates.map((e) => e.id)) },
    });
    const factories = await this.factoriesById(
      m,
      links.map((l) => l.factoryId),
    );
    const routes = await this.routesById(
      m,
      links.map((l) => l.routeId),
    );
    return links
      .sort((a, b) => b.requestedAt.getTime() - a.requestedAt.getTime())
      .map((l) => {
        const estate = estates.find((e) => e.id === l.estateId);
        const wait = l.status === 'rejected' ? waitingUntil([l], now) : null;
        return {
          id: l.id,
          estateId: l.estateId,
          estateName: estate?.name ?? '',
          factoryId: l.factoryId,
          factoryName: factories.get(l.factoryId)?.name ?? '',
          status: l.status,
          statusLabel: STATUS_LABELS[l.status],
          reason: l.status === 'rejected' ? l.decisionReason : null,
          reapplyAfter: wait ? wait.toISOString() : null,
          routeName:
            l.status === 'approved' || l.status === 'suspended'
              ? (routes.get(l.routeId ?? -1)?.name ?? null)
              : null,
          supplierNo:
            l.status === 'approved' || l.status === 'suspended'
              ? l.supplierNo
              : null,
          requestedAt: l.requestedAt.toISOString(),
          decidedAt: l.decidedAt ? l.decidedAt.toISOString() : null,
        };
      });
  }

  /** "Request to join" for one of the owner's estates. */
  async request(
    userId: number,
    estateId: number,
    factoryId: number,
    now = new Date(),
  ): Promise<OwnerMembership> {
    const owner = await this.db
      .getRepository(EstateOwnerEntity)
      .findOne({ where: { userId } });
    const created = await this.write(async (m) => {
      const estate = owner
        ? await m.getRepository(EstateEntity).findOne({
            where: { id: estateId, ownerId: owner.id },
          })
        : null;
      if (!owner || !estate) throw new NotFoundException('No such estate.');
      const factory = await m
        .getRepository(Factory)
        .findOne({ where: { id: factoryId } });
      if (!factory) throw new NotFoundException('No such factory.');
      const links = await m.getRepository(EstateMembershipEntity).find({
        where: { estateId, factoryId },
      });
      const refusal = requestRefusal(factory, links, now);
      if (refusal) throw new ConflictException(refusal);
      const repo = m.getRepository(EstateMembershipEntity);
      const saved = await repo.save(
        repo.create({
          estateId,
          factoryId,
          status: 'pending',
          routeId: null,
          supplierNo: null,
          payoutMethod: null,
          requestedBy: userId,
          requestedAt: now,
          decidedBy: null,
          decidedByName: null,
          decidedAt: null,
          decisionReason: null,
          reapplyAfter: null,
        }),
      );
      return { saved, estate, factory };
    });
    await this.audit.record(
      {
        name: owner?.name ?? 'Estate owner',
        role: 'Estate Owner',
        sub: userId,
      },
      {
        action: `Asked to join ${created.factory.name}`,
        module: 'Estate Owner',
        record: formatEstateId(estateId),
        recordHref: `/estates/memberships?request=${created.saved.id}`,
        details: created.estate.name,
      },
    );
    const mine = await this.listForOwner(userId, now);
    return mine.find((l) => l.id === created.saved.id) as OwnerMembership;
  }

  // ── Portal: the factory's queue ───────────────────────────────────────

  async queue(
    actor: MembershipActor,
    status?: MembershipStatus,
    now = new Date(),
  ): Promise<MembershipRequestRow[]> {
    const factoryId = actorFactoryId(actor);
    const links = await this.db.getRepository(EstateMembershipEntity).find({
      where: status ? { factoryId, status } : { factoryId },
    });
    const rows = await this.toRows(this.db, links, now);
    return rows.sort(queueOrder);
  }

  async detail(
    actor: MembershipActor,
    id: number,
    now = new Date(),
  ): Promise<MembershipRequestDetail> {
    const factoryId = actorFactoryId(actor);
    const repo = this.db.getRepository(EstateMembershipEntity);
    const link = await repo.findOne({ where: { id, factoryId } });
    if (!link) throw notFound();
    const sameEstate = await repo.find({
      where: { estateId: link.estateId, factoryId },
    });
    const rows = await this.toRows(this.db, sameEstate, now);
    const row = rows.find((r) => r.id === id) as MembershipRequestRow;
    return {
      ...row,
      history: rows
        .filter((r) => r.id !== id)
        .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt)),
    };
  }

  async approvalOptions(actor: MembershipActor): Promise<ApprovalOptions> {
    const factoryId = actorFactoryId(actor);
    const routes = await this.db
      .getRepository(RouteEntity)
      .find({ where: { factoryId } });
    const numbers = await this.db
      .getRepository(EstateMembershipEntity)
      .find({ where: { factoryId } });
    return {
      routes: routes
        .filter((r) => r.status !== 'archived')
        .map((r) => ({ id: r.id, name: r.name ?? `Route ${r.id}` }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      nextSupplierNo: nextSupplierNo(numbers.map((n) => n.supplierNo)),
      reapplyWaitDays: await this.reapplyWaitDays(factoryId),
    };
  }

  async approve(
    actor: MembershipActor,
    id: number,
    input: ApproveInput,
    now = new Date(),
  ): Promise<MembershipRequestRow> {
    const factoryId = actorFactoryId(actor);
    const supplierNo = normaliseSupplierNo(input.supplierNo ?? '');
    if (!supplierNo) {
      throw new BadRequestException(
        'Enter a supplier number: letters, digits or dashes, up to 20.',
      );
    }
    if (input.payoutMethod !== 'bank' && input.payoutMethod !== 'cash') {
      throw new BadRequestException('Choose how the owner is paid.');
    }
    const done = await this.write(async (m) => {
      const { link, estate, factory } = await this.lockPending(
        m,
        id,
        factoryId,
      );
      const route = await m
        .getRepository(RouteEntity)
        .findOne({ where: { id: input.routeId, factoryId } });
      if (!route) {
        throw new BadRequestException("Pick one of your factory's routes.");
      }
      if (route.status === 'archived') {
        throw new BadRequestException(
          `${route.name ?? 'That route'} is archived. Pick an active route.`,
        );
      }
      const taken = await m
        .getRepository(EstateMembershipEntity)
        .findOne({ where: { factoryId, supplierNo } });
      if (taken) {
        throw new ConflictException(
          `Supplier number ${supplierNo} is already used in this factory.`,
        );
      }
      // Until per-factory data is built (addendum §6 steps 4–5), the estate row carries the one
      // route that dispatch, collections and settlements read. Never take it from another factory.
      if (estate.routeId !== null) {
        const current = await m
          .getRepository(RouteEntity)
          .findOne({ where: { id: estate.routeId } });
        if (current && current.factoryId !== factoryId) {
          throw new ConflictException(
            'This estate already supplies another factory. Until per-factory records are built, an estate can supply one factory.',
          );
        }
      }
      const before = snapshot(link);
      link.status = 'approved';
      link.routeId = route.id;
      link.supplierNo = supplierNo;
      link.payoutMethod = input.payoutMethod;
      link.decidedBy = actor.sub;
      link.decidedByName = actor.name;
      link.decidedAt = now;
      link.reapplyAfter = null;
      await m.getRepository(EstateMembershipEntity).save(link);

      if (estate.routeId !== route.id) {
        estate.routeStopOrder = await nextStopOrder(
          m.getRepository(EstateEntity),
          route.id,
        );
      }
      estate.routeId = route.id;
      estate.routeName = route.name;
      estate.paymentMethod = input.payoutMethod;
      estate.lastUpdatedBy = actor.name;
      estate.lastUpdatedOn = now;
      await m.getRepository(EstateEntity).save(estate);

      await this.notifyOwner(m, estate, link, {
        title: `${factory.name} approved ${estate.name}`,
        body: `Supplier number ${supplierNo} · ${route.name ?? 'route ' + route.id}.`,
      });
      return { link, estate, factory, before, routeName: route.name };
    });
    await this.audit.record(actor, {
      action: `Approved ${done.estate.name} as a supplier`,
      module: 'Estate Owner',
      record: formatEstateId(done.estate.id),
      recordHref: `/estates/memberships?request=${id}`,
      details: `Supplier ${supplierNo} · ${done.routeName ?? ''} · ${input.payoutMethod}`,
      before: done.before,
      after: snapshot(done.link),
    });
    return this.row(done.link, now);
  }

  async reject(
    actor: MembershipActor,
    id: number,
    reason: string,
    now = new Date(),
  ): Promise<MembershipRequestRow> {
    const factoryId = actorFactoryId(actor);
    const why = (reason ?? '').trim();
    if (!why) throw new BadRequestException('Give a reason for rejecting.');
    const waitDays = await this.reapplyWaitDays(factoryId);
    const done = await this.write(async (m) => {
      const { link, estate, factory } = await this.lockPending(
        m,
        id,
        factoryId,
      );
      const before = snapshot(link);
      link.status = 'rejected';
      link.decisionReason = why;
      link.decidedBy = actor.sub;
      link.decidedByName = actor.name;
      link.decidedAt = now;
      link.reapplyAfter = reapplyDate(now, waitDays);
      await m.getRepository(EstateMembershipEntity).save(link);
      await this.notifyOwner(m, estate, link, {
        title: `${factory.name} turned down ${estate.name}`,
        body: `Reason: ${why}. You can ask again on ${formatDay(link.reapplyAfter)}.`,
      });
      return { link, estate, before };
    });
    await this.audit.record(actor, {
      action: `Rejected ${done.estate.name} as a supplier`,
      module: 'Estate Owner',
      record: formatEstateId(done.estate.id),
      recordHref: `/estates/memberships?request=${id}`,
      details: why,
      reason: why,
      before: done.before,
      after: snapshot(done.link),
    });
    return this.row(done.link, now);
  }

  /** Ends a rejected estate's waiting period now, so the owner may ask again (audited). */
  async allowEarlyRequest(
    actor: MembershipActor,
    id: number,
    reason: string,
    now = new Date(),
  ): Promise<MembershipRequestRow> {
    const factoryId = actorFactoryId(actor);
    const why = (reason ?? '').trim();
    if (!why) {
      throw new BadRequestException('Give a reason for allowing it early.');
    }
    const done = await this.write(async (m) => {
      const link = await m.getRepository(EstateMembershipEntity).findOne({
        where: { id, factoryId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!link) throw notFound();
      if (link.status !== 'rejected') {
        throw new ConflictException(
          'Only a rejected request has a waiting period.',
        );
      }
      if (!waitingUntil([link], now)) {
        throw new ConflictException('This estate can already ask again.');
      }
      const estate = await m
        .getRepository(EstateEntity)
        .findOne({ where: { id: link.estateId } });
      const factory = await m
        .getRepository(Factory)
        .findOne({ where: { id: factoryId } });
      const before = snapshot(link);
      link.reapplyAfter = now;
      await m.getRepository(EstateMembershipEntity).save(link);
      if (estate && factory) {
        await this.notifyOwner(m, estate, link, {
          title: `${factory.name}: you can ask again`,
          body: `${estate.name} can ask to join ${factory.name} again now.`,
          kind: 'early',
          at: now,
        });
      }
      return { link, estate, before };
    });
    await this.audit.record(actor, {
      action: `Allowed ${done.estate?.name ?? 'an estate'} to ask again early`,
      module: 'Estate Owner',
      record: formatEstateId(done.link.estateId),
      recordHref: `/estates/memberships?request=${id}`,
      details: why,
      reason: why,
      before: done.before,
      after: snapshot(done.link),
    });
    return this.row(done.link, now);
  }

  // ── Estates (used by EstatesService) ─────────────────────────────────

  /** Estates this factory works with: an approved or suspended link. */
  async linkedEstateIds(factoryId: number): Promise<Set<number>> {
    const links = await this.db.getRepository(EstateMembershipEntity).find({
      where: { factoryId, status: In(['approved', 'suspended']) },
    });
    return new Set(links.map((l) => l.estateId));
  }

  /**
   * EST-02: an estate the factory's Administrator registers in the portal is that factory's
   * approved supplier at once, on the route it was given. Returns the supplier number.
   */
  async linkOnRegistration(
    estate: EstateEntity,
    factoryId: number,
    actor: { name: string; sub?: number },
    now = new Date(),
  ): Promise<string> {
    if (estate.routeId === null) {
      throw new ConflictException('The estate has no route to link.');
    }
    // two registrations at the same moment may pick the same next number: try the next one
    for (let attempt = 0; ; attempt++) {
      const repo = this.db.getRepository(EstateMembershipEntity);
      const numbers = await repo.find({ where: { factoryId } });
      const supplierNo = nextSupplierNo(numbers.map((n) => n.supplierNo));
      try {
        await repo.save(
          repo.create({
            estateId: estate.id,
            factoryId,
            status: 'approved',
            routeId: estate.routeId,
            supplierNo,
            payoutMethod: estate.paymentMethod,
            requestedBy: null,
            requestedAt: now,
            decidedBy: actor.sub ?? null,
            decidedByName: actor.name,
            decidedAt: now,
            decisionReason: null,
            reapplyAfter: null,
          }),
        );
        return supplierNo;
      } catch (err) {
        const code = (
          (err as QueryFailedError).driverError as { code?: string } | undefined
        )?.code;
        if (code !== UNIQUE_VIOLATION || attempt >= 2) throw err;
      }
    }
  }

  /**
   * A deactivated estate's approved link with this factory becomes suspended: it stays listed in
   * the portal with its history, but can't request collection or ask again. Returns whether a link
   * was suspended.
   */
  async suspendForInactiveEstate(
    estateId: number,
    factoryId: number,
    actor: { name: string; sub?: number },
    now = new Date(),
  ): Promise<boolean> {
    return this.write(async (m) => {
      const repo = m.getRepository(EstateMembershipEntity);
      const link = await repo.findOne({
        where: { estateId, factoryId, status: 'approved' },
        lock: { mode: 'pessimistic_write' },
      });
      if (!link) return false;
      link.status = 'suspended';
      link.decidedBy = actor.sub ?? null;
      link.decidedByName = actor.name;
      link.decidedAt = now;
      await repo.save(link);
      const estate = await m
        .getRepository(EstateEntity)
        .findOne({ where: { id: estateId } });
      const factory = await m
        .getRepository(Factory)
        .findOne({ where: { id: factoryId } });
      if (estate && factory) {
        // the owner hears about every decision on a link, this one included
        await this.notifyOwner(m, estate, link, {
          title: `${factory.name} paused ${estate.name}`,
          body: `${factory.name} has paused this estate's link, so it can't request collection. Contact the factory.`,
          at: now,
        });
      }
      return true;
    });
  }

  // ── internals ────────────────────────────────────────────────────────

  /** The factory's own `estateMemberships.reapplyWaitDays` (`factory_settings`, M2). */
  private async reapplyWaitDays(factoryId: number): Promise<number> {
    return readReapplyWaitDays(
      await readFactorySetting(this.db, factoryId, MEMBERSHIP_SETTING_KEY),
    );
  }

  /** Locks a pending request of THIS factory (404 for any other factory's, 409 once decided). */
  private async lockPending(m: EntityManager, id: number, factoryId: number) {
    const link = await m.getRepository(EstateMembershipEntity).findOne({
      where: { id, factoryId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!link) throw notFound();
    if (link.status !== 'pending') {
      throw new ConflictException(
        `This request was already decided (${STATUS_LABELS[link.status]}).`,
      );
    }
    const estate = await m.getRepository(EstateEntity).findOne({
      where: { id: link.estateId },
      lock: { mode: 'pessimistic_write' },
    });
    const factory = await m
      .getRepository(Factory)
      .findOne({ where: { id: factoryId } });
    if (!estate || !factory) throw notFound();
    return { link, estate, factory };
  }

  /** The owner sees the decision in the app (written in the same transaction as the decision). */
  private async notifyOwner(
    m: EntityManager,
    estate: EstateEntity,
    link: EstateMembershipEntity,
    note: { title: string; body: string; kind?: string; at?: Date },
  ): Promise<void> {
    const owner = await m
      .getRepository(EstateOwnerEntity)
      .findOne({ where: { id: estate.ownerId } });
    if (!owner) return;
    const repo = m.getRepository(NotificationEntity);
    await repo.save(
      repo.create({
        userId: owner.userId,
        type: 'membership_decision',
        title: note.title.slice(0, 150),
        body: note.body,
        isRead: false,
        referenceId: estate.id,
        referenceType: 'estate',
        dedupeKey: `membership:${link.id}:${note.kind ?? link.status}${
          note.at ? `:${note.at.getTime()}` : ''
        }`,
      }),
    );
  }

  /** A transaction; a unique-index race becomes the same 409 the pre-checks give. */
  private async write<T>(fn: (m: EntityManager) => Promise<T>): Promise<T> {
    try {
      return await this.db.transaction(fn);
    } catch (err) {
      if (
        err instanceof QueryFailedError &&
        (err.driverError as { code?: string })?.code === UNIQUE_VIOLATION
      ) {
        const constraint = (err.driverError as { constraint?: string })
          .constraint;
        throw new ConflictException(
          constraint === 'uq_membership_supplier_no'
            ? 'That supplier number is already used in this factory.'
            : 'This estate already has an open request or link with this factory.',
        );
      }
      throw err;
    }
  }

  private async ownedEstates(m: EntityManager, userId: number) {
    const owner = await m
      .getRepository(EstateOwnerEntity)
      .findOne({ where: { userId } });
    if (!owner) return [];
    return m.getRepository(EstateEntity).find({ where: { ownerId: owner.id } });
  }

  private async factoriesById(m: EntityManager, ids: number[]) {
    const unique = [...new Set(ids)];
    const rows = unique.length
      ? await m.getRepository(Factory).find({ where: { id: In(unique) } })
      : [];
    return new Map(rows.map((f) => [f.id, f]));
  }

  private async routesById(m: EntityManager, ids: (number | null)[]) {
    const unique = [...new Set(ids.filter((i): i is number => i !== null))];
    const rows = unique.length
      ? await m.getRepository(RouteEntity).find({ where: { id: In(unique) } })
      : [];
    return new Map(rows.map((r) => [r.id, r]));
  }

  private async row(
    link: EstateMembershipEntity,
    now: Date,
  ): Promise<MembershipRequestRow> {
    const [row] = await this.toRows(this.db, [link], now);
    return row;
  }

  private async toRows(
    m: EntityManager,
    links: EstateMembershipEntity[],
    now: Date,
  ): Promise<MembershipRequestRow[]> {
    if (links.length === 0) return [];
    const estates = await m.getRepository(EstateEntity).find({
      where: { id: In([...new Set(links.map((l) => l.estateId))]) },
    });
    const owners = await m.getRepository(EstateOwnerEntity).find({
      where: { id: In([...new Set(estates.map((e) => e.ownerId))]) },
    });
    const routes = await this.routesById(
      m,
      links.map((l) => l.routeId),
    );
    return links.map((l) => {
      const estate = estates.find((e) => e.id === l.estateId);
      const owner = owners.find((o) => o.id === estate?.ownerId);
      const wait = l.status === 'rejected' ? waitingUntil([l], now) : null;
      return {
        id: l.id,
        estateId: formatEstateId(l.estateId),
        estateName: estate?.name ?? '',
        ownerName: owner?.name ?? '',
        ownerPhone: owner?.contact ?? '',
        location: estate?.location ?? '',
        address: estate?.address ?? null,
        areaAcres: estate?.areaAcres != null ? Number(estate.areaAcres) : null,
        lat: estate?.lat != null ? Number(estate.lat) : null,
        lng: estate?.lng != null ? Number(estate.lng) : null,
        registeredOn: estate?.registeredOn ?? null,
        status: l.status,
        statusLabel: STATUS_LABELS[l.status],
        requestedAt: l.requestedAt.toISOString(),
        decidedAt: l.decidedAt ? l.decidedAt.toISOString() : null,
        decidedByName: l.decidedByName,
        reason: l.decisionReason,
        reapplyAfter: wait ? wait.toISOString() : null,
        waiting: wait !== null,
        routeId: l.routeId,
        routeName:
          l.routeId !== null ? (routes.get(l.routeId)?.name ?? null) : null,
        supplierNo: l.supplierNo,
        payoutMethod: l.payoutMethod,
        hasBankDetails: Boolean(estate?.bankName && estate?.bankAccount),
      };
    });
  }
}

/**
 * The queue's order: every pending request first, oldest first (first come, first decided);
 * then decided links, newest decision first.
 */
export function queueOrder(
  a: MembershipRequestRow,
  b: MembershipRequestRow,
): number {
  const ap = a.status === 'pending';
  const bp = b.status === 'pending';
  if (ap !== bp) return ap ? -1 : 1;
  if (ap) return a.requestedAt.localeCompare(b.requestedAt);
  return (b.decidedAt ?? b.requestedAt).localeCompare(
    a.decidedAt ?? a.requestedAt,
  );
}

function notFound() {
  return new NotFoundException('No such membership request.');
}

/** What the audit log keeps of a link, before and after a decision. */
function snapshot(l: EstateMembershipEntity): Record<string, unknown> {
  return {
    status: l.status,
    routeId: l.routeId,
    supplierNo: l.supplierNo,
    payoutMethod: l.payoutMethod,
    reason: l.decisionReason,
    reapplyAfter: l.reapplyAfter ? l.reapplyAfter.toISOString() : null,
  };
}
