import { CollectionAgentEntity } from '../../dispatch/collection-agent.entity';
import { DispatchAccessService } from '../../dispatch/dispatch-access.service';
import { EstateOwnerEntity } from '../../estates/estate-owner.entity';
import { EstateEntity } from '../../estates/estate.entity';
import { FertilizerChargeEntity } from '../../fertilizer/fertilizer-charge.entity';
import { FertilizerDeliveryEntity } from '../../fertilizer/fertilizer-delivery.entity';
import { FertilizerRequestEntity } from '../../fertilizer/fertilizer-request.entity';
import {
  type EstateActor,
  PluckingAccessService,
} from '../../plucking/plucking-access.service';
import { EstateEmployee } from '../../users/estate-employee.entity';
import { EstateManager } from '../../users/estate-manager.entity';
import { FactoryEmployee } from '../../users/factory-employee.entity';
import type { User } from '../../users/user.entity';
import { CollectionSettingsService } from '../collection-settings.service';
import type { Actor } from '../collections.service';
import { ComplaintsOwnerService } from '../complaints-owner.service';
import { ComplaintsService } from '../complaints.service';
import { FakeRepo } from './fake-repo';
import { T0, buildGradingHarness, officer } from './grading-harness';

/**
 * Both kinds of complaint (#208) over in-memory fakes: the grading harness (estate 1 "Green Valley",
 * owner user 77, factory 1 staff 7 Officer / 8 Manager / 9 Administrator) plus a fertilizer request
 * on estate 1 delivered in two parts, a second owner's estate, and the estate's manager.
 */

export const FR = 'FR-2026-0014';
export const REQUEST_ID = 14;

/** The owner of estate 1 (Green Valley) and of nothing else. */
export const owner: EstateActor = { userId: 77, role: 'Estate Owner' };
/** Another owner, of estate 2 only. */
export const ownerB: EstateActor = { userId: 88, role: 'Estate Owner' };
/** The manager of estate 1. */
export const estateManager: EstateActor = {
  userId: 99,
  role: 'Estate Manager',
};

/** More factory 1 staff: two Administrators who took part in the request, and one who didn't. */
export const approverAdmin: Actor = {
  name: 'A. Bandara',
  role: 'Administrator',
  sub: 9,
  factoryId: 1,
};
export const handoverAdmin: Actor = {
  name: 'K. Herath',
  role: 'Administrator',
  sub: 12,
  factoryId: 1,
};
export const agentAdmin: Actor = {
  name: 'D. Silva',
  role: 'Administrator',
  sub: 13,
  factoryId: 1,
};
export const freeAdmin: Actor = {
  name: 'M. Perera',
  role: 'Administrator',
  sub: 14,
  factoryId: 1,
};
/** Factory 2's Administrator. */
export const adminB: Actor = {
  name: 'B. Admin',
  role: 'Administrator',
  sub: 21,
  factoryId: 2,
};

export const hoursBefore = (d: Date, h: number) =>
  new Date(d.getTime() - h * 3600_000);

export function buildComplaintsWorld() {
  const h = buildGradingHarness();
  const reg = <T extends object>(entity: unknown, repo: FakeRepo<T>) => {
    h.manager.register(entity, repo as unknown as FakeRepo<object>);
    return repo;
  };
  const requests = reg(
    FertilizerRequestEntity,
    new FakeRepo<FertilizerRequestEntity>(),
  );
  const deliveries = reg(
    FertilizerDeliveryEntity,
    new FakeRepo<FertilizerDeliveryEntity>(),
  );
  const charges = reg(
    FertilizerChargeEntity,
    new FakeRepo<FertilizerChargeEntity>(),
  );
  const agents = reg(
    CollectionAgentEntity,
    new FakeRepo<CollectionAgentEntity>(),
  );
  const estateStaff = reg(EstateEmployee, new FakeRepo<EstateEmployee>());
  const estateManagers = reg(EstateManager, new FakeRepo<EstateManager>());

  // permissions: defaults for both modules, plus two narrow roles
  for (const [role, module, level] of [
    ['Administrator', 'collection', 'approve'],
    ['Officer', 'collection', 'edit'],
    ['Manager', 'collection', 'view'],
    ['Administrator', 'fertilizer', 'approve'],
    ['Officer', 'fertilizer', 'edit'],
    ['Manager', 'fertilizer', 'view'],
  ])
    for (const factoryId of [1, 2])
      h.perms.seed({ role, module, level, factoryId });

  // factory 1 staff: the three Administrators of the request, a free one
  for (const id of [12, 13, 14]) {
    h.users.seed({ id, role: 'factory_admin', status: 'active' } as User);
    h.staff.seed({
      id: 400 + id,
      user_id: id,
      factory_id: 1,
    } as FactoryEmployee);
  }
  const names: Record<number, string> = {
    7: officer.name,
    8: 'R. Jayasuriya',
    9: approverAdmin.name,
    12: handoverAdmin.name,
    13: agentAdmin.name,
    14: freeAdmin.name,
    77: 'K. Perera',
    88: 'P. Silva',
  };
  h.users.seed({ id: 77, role: 'estate_owner', status: 'active' } as User);
  h.users.seed({ id: 88, role: 'estate_owner', status: 'active' } as User);
  for (const u of h.users.rows) u.name = names[u.id] ?? `User ${u.id}`;

  // the agents: agent 2 delivered the last part; their login is Administrator 13 (for the rule test)
  h.staff.seed(
    {
      id: 501,
      user_id: 31,
      factory_id: 1,
      name: 'N. Perera',
    } as FactoryEmployee,
    {
      id: 502,
      user_id: 13,
      factory_id: 1,
      name: 'D. Silva',
    } as FactoryEmployee,
  );
  agents.seed(
    { id: 1, employeeId: 501, factoryId: 1 } as CollectionAgentEntity,
    { id: 2, employeeId: 502, factoryId: 1 } as CollectionAgentEntity,
  );

  // estate 2 belongs to owner B (user 88); estate 1's manager is user 99
  h.estates.seed({
    id: 2,
    ownerId: 20,
    name: 'Hill Top Estate',
  } as EstateEntity);
  h.owners.seed({ id: 20, userId: 88, name: 'P. Silva' } as EstateOwnerEntity);
  estateStaff.seed({
    id: 5,
    user_id: 99,
    role: 'manager',
    is_active: true,
  } as EstateEmployee);
  estateManagers.seed({ id: 3, employee_id: 5, estate_id: 1 } as EstateManager);

  const settings = new CollectionSettingsService(h.settingRows as never);
  const access = new DispatchAccessService(h.perms as never);
  const service = new ComplaintsService(
    h.complaints as never,
    h.records as never,
    settings,
    access,
    h.audit as never,
  );
  const estateAccess = new PluckingAccessService(h.manager as never);
  const ownerService = new ComplaintsOwnerService(
    h.complaints as never,
    estateAccess,
    h.audit as never,
  );

  /** The request on estate 1: 20 kg on attempt 1 (30 h before T0), 30 kg on attempt 2 (2 h before). */
  const seedRequest = (
    over: Partial<FertilizerRequestEntity> = {},
    lastPartAt: Date = hoursBefore(T0, 2),
  ) => {
    requests.seed({
      id: REQUEST_ID,
      estateId: 1,
      ownerId: 10,
      factoryId: 1,
      item: 'Urea Fertilizer',
      quantityKg: '50.00',
      approvedQtyKg: '50.00',
      deliveredQtyKg: '50.00',
      ratePerKg: '90.00',
      paymentMethod: 'cash',
      status: 'Delivered',
      createdAt: new Date('2026-08-01T04:00:00.000Z'),
      ...over,
    } as FertilizerRequestEntity);
    deliveries.seed(
      {
        id: 1,
        requestId: REQUEST_ID,
        attemptNo: 1,
        estateId: 1,
        routeId: 3,
        scheduledDate: '2026-08-09',
        pickupAgentId: 1,
        handoverQtyKg: '20.00',
        handoverBy: handoverAdmin.name,
        handoverAt: hoursBefore(T0, 33),
        outcome: 'partial',
        deliveredQtyKg: '20.00',
        ownerName: 'K. Perera',
        ownerConfirmedAt: hoursBefore(T0, 30),
        recordedAt: hoursBefore(T0, 30),
        syncedAt: hoursBefore(T0, 30),
        cancelledAt: null,
      } as FertilizerDeliveryEntity,
      {
        id: 2,
        requestId: REQUEST_ID,
        attemptNo: 2,
        estateId: 1,
        routeId: 3,
        scheduledDate: '2026-08-10',
        pickupAgentId: 2,
        handoverQtyKg: '30.00',
        handoverBy: handoverAdmin.name,
        handoverAt: hoursBefore(lastPartAt, 3),
        outcome: 'delivered',
        deliveredQtyKg: '30.00',
        ownerName: 'K. Perera',
        ownerConfirmedAt: lastPartAt,
        // the device said an hour earlier; the server time is what counts
        recordedAt: hoursBefore(lastPartAt, 1),
        syncedAt: lastPartAt,
        cancelledAt: null,
      } as FertilizerDeliveryEntity,
    );
    charges.seed(
      {
        id: 1,
        fertilizerRequestId: REQUEST_ID,
        totalCharge: '1800.00',
      } as FertilizerChargeEntity,
      {
        id: 2,
        fertilizerRequestId: REQUEST_ID,
        totalCharge: '2700.00',
      } as FertilizerChargeEntity,
    );
    // who approved and who handed it over, as the fertilizer flow audits them
    for (const [userId, name, action] of [
      [9, approverAdmin.name, 'Approved fertilizer request'],
      [12, handoverAdmin.name, 'Recorded fertilizer handover'],
    ] as const)
      h.auditRows.rows.push({
        id: `AUD-F${h.auditRows.rows.length + 1}`,
        userId,
        userName: name,
        role: 'Administrator',
        action,
        module: 'Fertilizer',
        record: FR,
        recordHref: `/fertilizer/requests/${FR}`,
        details: null,
        before: null,
        after: null,
        reason: null,
        createdAt: hoursBefore(T0, 40),
        factoryId: 1,
      });
  };

  /** Owner notices (factory_id null) of type 'complaint', as [title, dedupeKey]. */
  const ownerNotices = () =>
    h.notifications.rows
      .filter((n) => n.type === 'complaint' && n.factoryId === null)
      .map((n) => [n.userId, n.title, n.dedupeKey]);
  /** Portal inbox notices of type 'complaint', as [userId, title]. */
  const staffNotices = () =>
    h.notifications.rows
      .filter((n) => n.type === 'complaint' && n.factoryId !== null)
      .map((n) => [n.userId, n.title]);

  /** Change one cell of the matrix, as an Administrator can on the Users page. */
  const setLevel = (role: string, module: string, level: string) => {
    for (const factoryId of [1, 2]) {
      const row = h.perms.rows.find(
        (r) =>
          r.role === role && r.module === module && r.factoryId === factoryId,
      );
      if (row) row.level = level;
      else h.perms.seed({ role, module, level, factoryId });
    }
  };

  return {
    h,
    setLevel,
    requests,
    deliveries,
    charges,
    agents,
    service,
    ownerService,
    seedRequest,
    ownerNotices,
    staffNotices,
  };
}
