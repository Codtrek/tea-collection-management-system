import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { Repository } from 'typeorm';
import { FactorySettingEntity } from '../admin/factory-setting.entity';
import type { AuditService } from '../audit/audit.service';
import { NotificationEntity } from '../dispatch/notification.entity';
import { FakeRepository } from '../dispatch/testing/fake-repository';
import { Factory } from '../users/factory.entity';
import { EstateMembershipEntity } from './estate-membership.entity';
import {
  EstateMembershipService,
  type MembershipActor,
} from './estate-membership.service';
import { EstateOwnerEntity } from './estate-owner.entity';
import { EstateEntity } from './estate.entity';
import { RouteEntity } from './route.entity';
import { routeRow } from '../route-management/testing/route-row';

/** The slice of EntityManager the service uses: getRepository + transaction. */
class FakeManager {
  constructor(private readonly repos: Map<unknown, unknown>) {}

  getRepository(entity: unknown): unknown {
    const repo = this.repos.get(entity);
    if (!repo) throw new Error(`no fake repository for ${String(entity)}`);
    return repo;
  }

  transaction<T>(fn: (m: FakeManager) => Promise<T>): Promise<T> {
    return fn(this);
  }
}

const T0 = new Date('2026-12-10T06:00:00Z');
const DAY = 86_400_000;

describe('EstateMembershipService (Multi-Factory-Addendum §4)', () => {
  let links: FakeRepository<EstateMembershipEntity>;
  let estates: FakeRepository<EstateEntity>;
  let notifications: FakeRepository<NotificationEntity>;
  let factories: FakeRepository<Factory>;
  let record: jest.Mock;
  let service: EstateMembershipService;

  // factory 1 (Tea King) and factory 2 (Hill Brew) are open; factory 3 is closed
  const officerA: MembershipActor = {
    name: 'S. Fernando',
    role: 'Officer',
    sub: 501,
    factoryId: 1,
  };
  const managerA: MembershipActor = {
    name: 'R. Silva',
    role: 'Manager',
    sub: 502,
    factoryId: 1,
  };
  const managerB: MembershipActor = {
    name: 'P. Dias',
    role: 'Manager',
    sub: 601,
    factoryId: 2,
  };
  const OWNER = 100; // users.id of the owner of estates 5 and 7
  const OTHER_OWNER = 200; // owner of estate 6

  beforeEach(() => {
    links = new FakeRepository<EstateMembershipEntity>();
    estates = new FakeRepository<EstateEntity>();
    notifications = new FakeRepository<NotificationEntity>();
    factories = new FakeRepository<Factory>().seed(
      factory(1, 'Tea King'),
      factory(2, 'Hill Brew'),
      { ...factory(3, 'Closed Co'), status: 'inactive' },
    );
    const routes = new FakeRepository<RouteEntity>().seed(
      routeRow({ id: 10, factoryId: 1, name: 'North' }),
      routeRow({ id: 11, factoryId: 1, name: 'South' }),
      routeRow({ id: 20, factoryId: 2, name: 'East' }),
      routeRow({
        id: 12,
        factoryId: 1,
        name: 'Old West',
        status: 'archived',
        archivedAt: new Date('2026-11-01T00:00:00Z'),
      }),
    );
    const owners = new FakeRepository<EstateOwnerEntity>().seed(
      owner(1, OWNER, 'K. Perera'),
      owner(2, OTHER_OWNER, 'N. Silva'),
    );
    estates.seed(
      estate(5, 1, 'Green Valley'),
      estate(6, 2, 'Hill Top'),
      // already routed by factory 2 (its one route until per-factory records exist)
      { ...estate(7, 1, 'River Side'), routeId: 20, routeName: 'East' },
    );
    // each factory's own setting (M2); factory 2 has none and uses the default
    const settings = new FakeRepository<FactorySettingEntity>(null).seed({
      factoryId: 1,
      key: 'estateMemberships',
      value: { reapplyWaitDays: 14 },
      updatedBy: null,
      updatedAt: null,
    });
    const manager = new FakeManager(
      new Map<unknown, unknown>([
        [EstateMembershipEntity, links],
        [EstateEntity, estates],
        [EstateOwnerEntity, owners],
        [Factory, factories],
        [RouteEntity, routes],
        [NotificationEntity, notifications],
        [FactorySettingEntity, settings],
      ]),
    );
    record = jest.fn().mockResolvedValue(undefined);
    service = new EstateMembershipService(
      { manager } as unknown as Repository<EstateMembershipEntity>,
      { record } as unknown as AuditService,
    );
  });

  const ask = (estateId: number, factoryId: number, at = T0, userId = OWNER) =>
    service.request(userId, estateId, factoryId, at);

  describe('owner asks to join, per estate', () => {
    it('creates a pending link, audited, that the owner sees with the factory name', async () => {
      const link = await ask(5, 1);
      expect(link).toMatchObject({
        estateId: 5,
        estateName: 'Green Valley',
        factoryName: 'Tea King',
        status: 'pending',
        statusLabel: 'Pending',
        routeName: null,
        supplierNo: null,
      });
      expect(record).toHaveBeenCalledWith(
        expect.objectContaining({ role: 'Estate Owner', sub: OWNER }),
        expect.objectContaining({
          action: 'Asked to join Tea King',
          record: 'EST-0005',
        }),
      );
    });

    it('one estate can ask several factories', async () => {
      await ask(5, 1);
      await ask(5, 2);
      const mine = await service.listForOwner(OWNER, T0);
      expect(mine.map((l) => l.factoryName).sort()).toEqual([
        'Hill Brew',
        'Tea King',
      ]);
    });

    it("refuses another owner's estate, an unknown factory and a closed one", async () => {
      await expect(ask(6, 1)).rejects.toBeInstanceOf(NotFoundException);
      await expect(ask(5, 99)).rejects.toBeInstanceOf(NotFoundException);
      await expect(ask(5, 3)).rejects.toThrow(
        "Closed Co isn't open on the platform.",
      );
      expect(links.rows).toHaveLength(0);
    });

    it('refuses a factory that is not accepting new suppliers', async () => {
      factories.rows[0].acceptingNewSuppliers = false;
      await expect(ask(5, 1)).rejects.toThrow(
        "Tea King isn't taking new suppliers right now.",
      );
    });

    it('refuses a second request while one is pending', async () => {
      await ask(5, 1);
      await expect(ask(5, 1)).rejects.toBeInstanceOf(ConflictException);
      expect(links.rows).toHaveLength(1);
    });
  });

  describe("factory A's approver can't see or decide factory B's requests", () => {
    it('the queue holds only the factory’s own requests', async () => {
      await ask(5, 1);
      await ask(6, 2, T0, OTHER_OWNER);
      const a = await service.queue(officerA, undefined, T0);
      const b = await service.queue(managerB, undefined, T0);
      expect(a.map((r) => r.estateName)).toEqual(['Green Valley']);
      expect(b.map((r) => r.estateName)).toEqual(['Hill Top']);
    });

    it("each read or decision on the other factory's request is 404 and changes nothing", async () => {
      const { id } = await ask(5, 1);
      const calls = [
        () => service.detail(managerB, id, T0),
        () =>
          service.approve(managerB, id, {
            routeId: 20,
            supplierNo: '0001',
            payoutMethod: 'cash',
          }),
        () => service.reject(managerB, id, 'not ours'),
        () => service.allowEarlyRequest(managerB, id, 'not ours'),
      ];
      for (const call of calls) {
        await expect(call()).rejects.toBeInstanceOf(NotFoundException);
      }
      expect(links.rows[0].status).toBe('pending');
      expect(notifications.rows).toHaveLength(0);
      expect(record).toHaveBeenCalledTimes(1); // only the owner's request
    });

    it('the detail shows only this factory’s history of the estate', async () => {
      const first = await ask(5, 1);
      await service.reject(officerA, first.id, 'Too far', T0);
      await ask(5, 2);
      await service.allowEarlyRequest(officerA, first.id, 'Road fixed', T0);
      const second = await ask(5, 1, new Date(T0.getTime() + 1000));
      const detail = await service.detail(officerA, second.id, T0);
      expect(detail.history.map((h) => h.id)).toEqual([first.id]);
    });

    it("refuses a portal login that isn't linked to a factory", async () => {
      await expect(
        service.queue({ ...officerA, factoryId: undefined }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('approve', () => {
    const terms = {
      routeId: 10,
      supplierNo: ' 0043 ',
      payoutMethod: 'bank' as const,
    };

    it("sets the factory's route, supplier number and payout; the estate, the owner and the audit log follow", async () => {
      const { id } = await ask(5, 1);
      const row = await service.approve(officerA, id, terms, T0);
      expect(row).toMatchObject({
        status: 'approved',
        routeName: 'North',
        supplierNo: '0043',
        payoutMethod: 'bank',
        decidedByName: 'S. Fernando',
      });
      const e = estates.rows.find((x) => x.id === 5);
      expect(e).toMatchObject({
        routeId: 10,
        routeName: 'North',
        paymentMethod: 'bank',
        lastUpdatedBy: 'S. Fernando',
      });
      expect(notifications.rows).toEqual([
        expect.objectContaining({
          userId: OWNER,
          type: 'membership_decision',
          title: 'Tea King approved Green Valley',
          referenceId: 5,
          referenceType: 'estate',
        }),
      ]);
      expect(record).toHaveBeenLastCalledWith(
        officerA,
        expect.objectContaining({
          action: 'Approved Green Valley as a supplier',
          before: expect.objectContaining({
            status: 'pending',
          }) as Record<string, unknown>,
          after: expect.objectContaining({
            status: 'approved',
            supplierNo: '0043',
            routeId: 10,
          }) as Record<string, unknown>,
        }),
      );
      const mine = await service.listForOwner(OWNER, T0);
      expect(mine[0]).toMatchObject({
        status: 'approved',
        routeName: 'North',
        supplierNo: '0043',
      });
    });

    it('the Manager can approve too', async () => {
      const { id } = await ask(5, 1);
      await expect(
        service.approve(managerA, id, terms, T0),
      ).resolves.toMatchObject({ status: 'approved' });
    });

    it("puts the estate at the end of the route's stops", async () => {
      estates.seed({
        ...estate(8, 2, 'Already On North'),
        routeId: 10,
        routeName: 'North',
        routeStopOrder: 3,
      });
      const { id } = await ask(5, 1);
      await service.approve(officerA, id, terms, T0);
      expect(estates.rows.find((x) => x.id === 5)).toMatchObject({
        routeId: 10,
        routeStopOrder: 4,
      });
    });

    it('refuses an archived route and leaves the request pending', async () => {
      const { id } = await ask(5, 1);
      await expect(
        service.approve(officerA, id, { ...terms, routeId: 12 }),
      ).rejects.toThrow('Old West is archived. Pick an active route.');
      expect(links.rows[0].status).toBe('pending');
      expect(estates.rows.find((x) => x.id === 5)?.routeId).toBeNull();
    });

    it("refuses another factory's route", async () => {
      const { id } = await ask(5, 1);
      await expect(
        service.approve(officerA, id, { ...terms, routeId: 20 }),
      ).rejects.toThrow("Pick one of your factory's routes.");
      expect(links.rows[0].status).toBe('pending');
    });

    it('a supplier number is unique within the factory, not across factories', async () => {
      const first = await ask(5, 1);
      await service.approve(officerA, first.id, terms, T0);
      const other = await ask(6, 1, T0, OTHER_OWNER);
      await expect(
        service.approve(officerA, other.id, { ...terms, supplierNo: '0043' }),
      ).rejects.toThrow(
        'Supplier number 0043 is already used in this factory.',
      );
      const atB = await ask(6, 2, T0, OTHER_OWNER);
      await expect(
        service.approve(
          managerB,
          atB.id,
          { routeId: 20, supplierNo: '0043', payoutMethod: 'cash' },
          T0,
        ),
      ).resolves.toMatchObject({ supplierNo: '0043' });
    });

    it('rejects a bad supplier number or payout', async () => {
      const { id } = await ask(5, 1);
      await expect(
        service.approve(officerA, id, { ...terms, supplierNo: 'a b' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.approve(officerA, id, {
          ...terms,
          payoutMethod: 'cheque' as 'bank',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('a request is decided once', async () => {
      const { id } = await ask(5, 1);
      await service.approve(officerA, id, terms, T0);
      await expect(
        service.approve(managerA, id, { ...terms, supplierNo: '0044' }),
      ).rejects.toThrow('This request was already decided (Approved).');
      await expect(service.reject(managerA, id, 'late')).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('never takes an estate another factory routes (one factory per estate until step 5)', async () => {
      const { id } = await ask(7, 1);
      await expect(service.approve(officerA, id, terms, T0)).rejects.toThrow(
        'This estate already supplies another factory.',
      );
      expect(estates.rows.find((e) => e.id === 7)?.routeId).toBe(20);
    });
  });

  describe('reject, the waiting period and an early re-request', () => {
    it('needs a reason', async () => {
      const { id } = await ask(5, 1);
      await expect(service.reject(officerA, id, '  ')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(links.rows[0].status).toBe('pending');
    });

    it('rejects with the reason; the owner is told and must wait 14 days', async () => {
      const { id } = await ask(5, 1);
      const row = await service.reject(officerA, id, 'Route is full', T0);
      expect(row).toMatchObject({
        status: 'rejected',
        reason: 'Route is full',
        waiting: true,
        reapplyAfter: new Date(T0.getTime() + 14 * DAY).toISOString(),
      });
      expect(notifications.rows[0]).toMatchObject({
        userId: OWNER,
        title: 'Tea King turned down Green Valley',
        body: 'Reason: Route is full. You can ask again on 24 Dec 2026.',
      });
      expect(record).toHaveBeenLastCalledWith(
        officerA,
        expect.objectContaining({
          action: 'Rejected Green Valley as a supplier',
          reason: 'Route is full',
        }),
      );
      await expect(ask(5, 1, new Date(T0.getTime() + DAY))).rejects.toThrow(
        'You can ask again on 24 Dec 2026.',
      );
      await expect(
        ask(5, 1, new Date(T0.getTime() + 14 * DAY + 1)),
      ).resolves.toMatchObject({ status: 'pending' });
    });

    it('the approver can allow an early re-request (audited, owner told)', async () => {
      const { id } = await ask(5, 1);
      await service.reject(officerA, id, 'Route is full', T0);
      const later = new Date(T0.getTime() + 2 * DAY);
      const row = await service.allowEarlyRequest(
        managerA,
        id,
        'New route opened',
        later,
      );
      expect(row).toMatchObject({ status: 'rejected', waiting: false });
      expect(record).toHaveBeenLastCalledWith(
        managerA,
        expect.objectContaining({
          action: 'Allowed Green Valley to ask again early',
          reason: 'New route opened',
        }),
      );
      expect(notifications.rows).toHaveLength(2);
      await expect(
        ask(5, 1, new Date(later.getTime() + 1)),
      ).resolves.toMatchObject({ status: 'pending' });
    });

    it('allow early: only a rejected request still inside its wait', async () => {
      const { id } = await ask(5, 1);
      await expect(
        service.allowEarlyRequest(officerA, id, 'x', T0),
      ).rejects.toThrow('Only a rejected request has a waiting period.');
      await service.reject(officerA, id, 'Route is full', T0);
      await expect(
        service.allowEarlyRequest(
          officerA,
          id,
          'x',
          new Date(T0.getTime() + 15 * DAY),
        ),
      ).rejects.toThrow('This estate can already ask again.');
      await expect(
        service.allowEarlyRequest(officerA, id, ' ', T0),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('lookups', () => {
    it("approval options: the factory's own active routes and the next free supplier number", async () => {
      const { id } = await ask(5, 1);
      await service.approve(
        officerA,
        id,
        { routeId: 11, supplierNo: '0042', payoutMethod: 'cash' },
        T0,
      );
      await expect(service.approvalOptions(officerA)).resolves.toEqual({
        routes: [
          { id: 10, name: 'North' },
          { id: 11, name: 'South' },
        ],
        nextSupplierNo: '0043',
        reapplyWaitDays: 14,
      });
    });

    it('a queue row carries what the reviewer checks: address, area, map pin, registration date', async () => {
      estates.seed({
        ...estate(8, 1, 'Pinned Estate'),
        lat: '7.290572',
        lng: '80.633728',
      });
      await ask(5, 1);
      await ask(8, 1, new Date(T0.getTime() + 1000));
      const [unpinned, pinned] = await service.queue(officerA, 'pending', T0);
      expect(unpinned).toMatchObject({
        estateName: 'Green Valley',
        address: 'Main Rd',
        areaAcres: 2.5,
        lat: null,
        lng: null,
        registeredOn: '2026-12-01',
      });
      expect(pinned).toMatchObject({ lat: 7.290572, lng: 80.633728 });
    });

    it('the queue lists every pending request first (oldest first), then decisions (newest first)', async () => {
      estates.seed(estate(8, 1, 'Eight'), estate(9, 1, 'Nine'));
      const first = await ask(5, 1, T0);
      const second = await ask(8, 1, new Date(T0.getTime() + DAY));
      const third = await ask(9, 1, new Date(T0.getTime() + 2 * DAY));
      // decided after the later requests were made: still listed after every pending one
      await service.reject(
        officerA,
        first.id,
        'Too far',
        new Date(T0.getTime() + 3 * DAY),
      );
      const rows = await service.queue(officerA, undefined, T0);
      expect(rows.map((r) => [r.estateName, r.status])).toEqual([
        ['Eight', 'pending'],
        ['Nine', 'pending'],
        ['Green Valley', 'rejected'],
      ]);
      expect(second.id).toBeLessThan(third.id);
    });

    it('linked estates: approved or suspended links of the factory only', async () => {
      const a = await ask(5, 1);
      await service.approve(
        officerA,
        a.id,
        { routeId: 10, supplierNo: '1', payoutMethod: 'cash' },
        T0,
      );
      await ask(6, 1, T0, OTHER_OWNER); // pending: not linked
      expect([...(await service.linkedEstateIds(1))]).toEqual([5]);
      expect([...(await service.linkedEstateIds(2))]).toEqual([]);
    });

    it("a deactivated estate's approved link becomes suspended: listed, but it can't ask again", async () => {
      const { id } = await ask(5, 1);
      await service.approve(
        officerA,
        id,
        { routeId: 10, supplierNo: '0043', payoutMethod: 'cash' },
        T0,
      );
      await expect(
        service.suspendForInactiveEstate(5, 2, { name: 'B admin' }, T0),
      ).resolves.toBe(false); // another factory's link is untouched
      await expect(
        service.suspendForInactiveEstate(
          5,
          1,
          { name: 'A. Bandara', sub: 1 },
          T0,
        ),
      ).resolves.toBe(true);
      expect(links.rows[0]).toMatchObject({
        status: 'suspended',
        decidedByName: 'A. Bandara',
      });
      // the owner is told, like any other decision on the link
      expect(notifications.rows.at(-1)).toMatchObject({
        userId: OWNER,
        type: 'membership_decision',
        referenceId: 5,
        isRead: false,
      });
      expect(notifications.rows.at(-1)?.title).toMatch(/paused/);
      expect([...(await service.linkedEstateIds(1))]).toEqual([5]);
      await expect(ask(5, 1)).rejects.toThrow('has paused this estate');
    });

    it("the portal's own registration links the estate with the next number", async () => {
      const e = { ...estate(9, 1, 'Portal Estate'), routeId: 11 };
      estates.seed(e);
      await expect(
        service.linkOnRegistration(e, 1, { name: 'A. Bandara', sub: 1 }, T0),
      ).resolves.toBe('0001');
      expect(links.rows[0]).toMatchObject({
        estateId: 9,
        factoryId: 1,
        status: 'approved',
        routeId: 11,
        supplierNo: '0001',
        payoutMethod: 'bank',
      });
    });
  });
});

function factory(id: number, name: string): Factory {
  return {
    id,
    name,
    location: 'Kandy',
    status: 'active',
    contactPhone: null,
    contactEmail: null,
    acceptingNewSuppliers: true,
  };
}

function owner(id: number, userId: number, name: string): EstateOwnerEntity {
  return {
    id,
    userId,
    name,
    nic: null,
    contact: '0771234567',
    email: null,
  };
}

function estate(id: number, ownerId: number, name: string): EstateEntity {
  return {
    id,
    ownerId,
    managerId: null,
    name,
    areaAcres: '2.50',
    location: 'Kandy',
    address: 'Main Rd',
    routeId: null,
    routeName: null,
    routeStopOrder: null,
    selfDelivery: false,
    status: 'active',
    ytdDeliveriesKg: '0',
    bankName: null,
    bankBranch: null,
    bankAccount: null,
    paymentMethod: 'bank',
    lastUpdatedBy: null,
    lastUpdatedOn: null,
    registeredOn: '2026-12-01',
    lat: null,
    lng: null,
    createdAt: new Date('2026-12-01T00:00:00Z'),
  };
}
