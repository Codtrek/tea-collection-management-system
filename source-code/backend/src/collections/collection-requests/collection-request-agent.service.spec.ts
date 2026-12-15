import { ConflictException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { CollectionRequestAgentService } from './collection-request-agent.service';
import { CollectionRequestEntity } from './tea-collection-request.entity';
import type { CollectionRequestAssignmentEntity } from './tea-collection-request-assignment.entity';

const NOW = new Date('2026-12-22T04:00:00.000Z');
const agent = {
  agentId: 8,
  employeeId: 'EMP-0008',
  hrEmployeeId: 8,
  userId: 80,
  name: 'Collector One',
  factoryId: 3,
  isAvailable: true,
};

function makeRequest(
  id: number,
  routeId: number,
  status: CollectionRequestEntity['status'] = 'open',
): CollectionRequestEntity {
  return {
    id,
    estateId: id + 100,
    estate: {
      id: id + 100,
      ownerId: 50,
      name: `Estate ${id}`,
      location: 'Nuwara Eliya',
      address: 'Tea Road',
      routeId,
      status: 'active',
    } as CollectionRequestEntity['estate'],
    factoryId: 3,
    factory: {
      id: 3,
      name: 'Factory Three',
    } as CollectionRequestEntity['factory'],
    requestedByUserId: 50,
    teaWeightKg: '42.50',
    notes: 'Ready for collection',
    status,
    createdAt: NOW,
    updatedAt: NOW,
    cancelledAt: null,
    assignments: [],
  } as CollectionRequestEntity;
}

function makeHarness() {
  const firstRequest = makeRequest(101, 5);
  const requestRows = [firstRequest];
  const requestSave = jest.fn().mockResolvedValue(firstRequest);
  const requestFindOne = jest.fn().mockResolvedValue(firstRequest);
  const assignmentCreate = jest
    .fn()
    .mockImplementation(
      (value: Partial<CollectionRequestAssignmentEntity>) =>
        value as CollectionRequestAssignmentEntity,
    );
  const assignmentSave = jest
    .fn()
    .mockImplementation((value: CollectionRequestAssignmentEntity) =>
      Promise.resolve({ id: 701, ...value }),
    );
  const assignmentFindOne = jest.fn().mockResolvedValue(null);
  const assignmentFind = jest.fn().mockResolvedValue([]);
  const requestFindOptions: { value: unknown } = { value: undefined };

  const transactionRequestRepository = {
    findOne: requestFindOne,
    save: requestSave,
  };
  const transactionAssignmentRepository = {
    create: assignmentCreate,
    save: assignmentSave,
    findOne: assignmentFindOne,
  };
  const manager = {
    getRepository: jest.fn((entity) =>
      entity === CollectionRequestEntity
        ? transactionRequestRepository
        : transactionAssignmentRepository,
    ),
  };
  const transaction = <T>(callback: (manager: EntityManager) => Promise<T>) =>
    callback(manager as unknown as EntityManager);

  const requests = {
    find: jest.fn((options: unknown) => {
      requestFindOptions.value = options;
      return Promise.resolve(requestRows);
    }),
    manager: { transaction },
  };
  const assignments = { find: assignmentFind };
  const routes = {
    find: jest.fn().mockResolvedValue([
      { id: 5, factoryId: 3, status: 'active' },
      { id: 6, factoryId: 3, status: 'active' },
    ]),
    findOne: jest.fn().mockResolvedValue({ id: 5 }),
  };
  const owners = {
    find: jest
      .fn()
      .mockResolvedValue([
        { id: 50, name: 'Owner One', contact: '0771234567' },
      ]),
  };
  const agents = { me: jest.fn().mockResolvedValue(agent) };
  const routeResolver = {
    getAgentsForRoutes: jest.fn().mockResolvedValue(
      new Map([
        [5, { agentId: agent.agentId }],
        [6, { agentId: 9 }],
      ]),
    ),
    getAgentForRoute: jest.fn().mockResolvedValue({ agentId: agent.agentId }),
  };
  const routeSchedule = {
    scheduledRoutesOn: jest.fn().mockResolvedValue(new Set([5])),
    isScheduled: jest.fn().mockResolvedValue(true),
  };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };

  const service = new CollectionRequestAgentService(
    requests as never,
    assignments as never,
    routes as never,
    owners as never,
    agents as never,
    routeResolver as never,
    routeSchedule as never,
    audit as never,
  );

  return {
    service,
    requests,
    requestFindOptions,
    firstRequest,
    requestRows,
    requestSave,
    requestFindOne,
    assignmentCreate,
    assignmentSave,
    assignmentFindOne,
    assignmentFind,
    transaction,
    routes,
    owners,
    agents,
    routeResolver,
    routeSchedule,
    audit,
  };
}

describe('CollectionRequestAgentService', () => {
  it('lists only open requests on routes currently resolved to the authenticated agent', async () => {
    const h = makeHarness();

    await expect(h.service.listPending(80, NOW)).resolves.toEqual([
      expect.objectContaining({
        id: 101,
        requestId: 101,
        estateId: 201,
        estateName: 'Estate 101',
        name: 'Estate 101',
        owner: 'Owner One',
        phone: '0771234567',
        factoryId: 3,
        factoryName: 'Factory Three',
        estimatedWeight: 42.5,
        estimatedWeightKg: '42.50',
        notes: 'Ready for collection',
        status: 'pending',
      }),
    ]);

    expect(h.agents.me).toHaveBeenCalledWith(80);
    expect(h.routeResolver.getAgentsForRoutes).toHaveBeenCalledWith(
      [5, 6],
      '2026-12-22',
    );
    expect(h.routeSchedule.scheduledRoutesOn).toHaveBeenCalledWith(
      '2026-12-22',
    );
    expect(h.requestFindOptions.value).toMatchObject({
      where: {
        status: 'open',
        factoryId: 3,
        estate: { status: 'active' },
      },
    });
  });

  it('does not list a request already rejected by this agent', async () => {
    const h = makeHarness();
    h.assignmentFind.mockResolvedValue([
      {
        requestId: 101,
        agentId: agent.agentId,
        status: 'rejected',
      },
    ]);

    await expect(h.service.listPending(80, NOW)).resolves.toEqual([]);
  });

  it('does not list requests for routes that are not scheduled today', async () => {
    const h = makeHarness();
    h.routeSchedule.scheduledRoutesOn.mockResolvedValue(new Set());

    await expect(h.service.listPending(80, NOW)).resolves.toEqual([]);
    expect(h.requests.find).not.toHaveBeenCalled();
  });

  it('accepts under a request-row lock and atomically stores the assignment and request status', async () => {
    const h = makeHarness();

    await expect(h.service.accept(80, 101, NOW)).resolves.toMatchObject({
      requestId: 101,
      assignmentId: 701,
      requestStatus: 'accepted',
      assignmentStatus: 'accepted',
      acceptedAt: NOW.toISOString(),
    });

    expect(h.requestFindOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 101 },
        lock: { mode: 'pessimistic_write' },
      }),
    );
    expect(h.assignmentCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: 101,
        agentId: agent.agentId,
        status: 'accepted',
        acceptedAt: NOW,
      }),
    );
    expect(h.firstRequest.status).toBe('accepted');
    expect(h.requestSave).toHaveBeenCalledWith(h.firstRequest);
    expect(h.audit.record).toHaveBeenCalled();
  });

  it('rejects without closing the request so another eligible agent can still see it', async () => {
    const h = makeHarness();

    await expect(h.service.reject(80, 101, NOW)).resolves.toMatchObject({
      requestId: 101,
      assignmentId: 701,
      requestStatus: 'open',
      assignmentStatus: 'rejected',
      rejectedAt: NOW.toISOString(),
    });

    expect(h.assignmentCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: 101,
        agentId: agent.agentId,
        status: 'rejected',
        acceptedAt: null,
        rejectedAt: NOW,
      }),
    );
    expect(h.firstRequest.status).toBe('open');
    expect(h.requestSave).not.toHaveBeenCalled();
    expect(h.audit.record).toHaveBeenCalled();
  });

  it('refuses a repeated rejection by the same agent', async () => {
    const h = makeHarness();
    h.assignmentFindOne.mockResolvedValueOnce({ status: 'rejected' });

    await expect(h.service.reject(80, 101, NOW)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(h.assignmentSave).not.toHaveBeenCalled();
  });

  it('refuses a request that another collector has already accepted', async () => {
    const h = makeHarness();
    h.assignmentFindOne.mockResolvedValueOnce(null).mockResolvedValueOnce({
      status: 'accepted',
    });

    await expect(h.service.accept(80, 101, NOW)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(h.assignmentSave).not.toHaveBeenCalled();
    expect(h.firstRequest.status).toBe('open');
  });
});
