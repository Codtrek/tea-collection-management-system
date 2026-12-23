import { ConflictException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { CollectionRequestAgentService } from './collection-request-agent.service';
import { CollectionRequestEntity } from './tea-collection-request.entity';
import { CollectionRequestAssignmentEntity } from './tea-collection-request-assignment.entity';
import { TeaCollectionVerificationEntity } from './tea-collection-verification.entity';
import type { User } from '../../users/user.entity';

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
  factoryId = 3,
  estateStatus = 'active',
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
      status: estateStatus,
    } as CollectionRequestEntity['estate'],
    factoryId,
    factory: {
      id: factoryId,
      name: `Factory ${factoryId}`,
    } as CollectionRequestEntity['factory'],
    pluckingReportId: null,
    pluckingReport: null,
    requestedByUserId: 50,
    requestedBy: { id: 50 } as User,
    teaWeightKg: '42.50',
    notes: 'Ready for collection',
    status,
    createdAt: NOW,
    updatedAt: NOW,
    cancelledAt: status === 'cancelled' ? NOW : null,
    cancellationReason: status === 'cancelled' ? 'Tea is not ready' : null,
    cancelledByUserId: status === 'cancelled' ? 50 : null,
    cancelledBy: null,
    assignments: [],
  } as CollectionRequestEntity;
}

function makeHarness(options?: {
  agent?: typeof agent;
  requestRows?: CollectionRequestEntity[];
  assignmentRows?: {
    requestId: number;
    agentId: number;
    status: CollectionRequestAssignmentEntity['status'];
    acceptedAt?: Date | null;
    rejectedAt?: Date | null;
    rejectionReason?: string | null;
    collectedAt?: Date | null;
    collectedWeightKg?: string | null;
    deliveredAt?: Date | null;
    receivedWeightKg?: string | null;
    cancelledAt?: Date | null;
    cancellationReason?: string | null;
  }[];
}) {
  const currentAgent = options?.agent ?? agent;
  const firstRequest = options?.requestRows?.[0] ?? makeRequest(101, 5);
  const requestRows = options?.requestRows ?? [firstRequest];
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
    .mockImplementation((value: CollectionRequestAssignmentEntity) => {
      const saved = {
        ...value,
        id: 701,
        request: requestRows.find((request) => request.id === value.requestId),
      };
      assignmentRows.push(saved);
      return Promise.resolve(saved);
    });
  const assignmentFindOne = jest.fn().mockResolvedValue(null);
  const assignmentRows = options?.assignmentRows ?? [];
  const assignmentFind = jest.fn((findOptions: unknown) => {
    const query = findOptions as {
      where: {
        requestId?: { value: number[] };
        agentId?: number;
        status?: { value: string[] };
      };
    };
    if (query.where.agentId !== undefined) {
      return Promise.resolve(
        assignmentRows
          .filter(
            (row) =>
              row.agentId === query.where.agentId &&
              query.where.status?.value.includes(row.status),
          )
          .map((row) => ({
            ...row,
            request:
              'request' in row
                ? row.request
                : requestRows.find((request) => request.id === row.requestId),
          })),
      );
    }
    const requestIds = query.where.requestId?.value ?? [];
    return Promise.resolve(
      assignmentRows.filter((row) => requestIds.includes(row.requestId)),
    );
  });
  const requestFindOptions: { value: unknown; calls: unknown[] } = {
    value: undefined,
    calls: [],
  };

  const transactionRequestRepository = {
    findOne: requestFindOne,
    save: requestSave,
  };
  const transactionAssignmentRepository = {
    create: assignmentCreate,
    save: assignmentSave,
    findOne: assignmentFindOne,
  };
  const verificationSave = jest
    .fn()
    .mockImplementation((value) => Promise.resolve(value));
  const evidenceSave = jest
    .fn()
    .mockImplementation((value) => Promise.resolve(value));
  const manager = {
    getRepository: jest.fn((entity) =>
      entity === CollectionRequestEntity
        ? transactionRequestRepository
        : entity === CollectionRequestAssignmentEntity
          ? transactionAssignmentRepository
          : entity === TeaCollectionVerificationEntity
            ? { save: verificationSave }
            : { save: evidenceSave },
    ),
  };
  const transaction = <T>(callback: (manager: EntityManager) => Promise<T>) =>
    callback(manager as unknown as EntityManager);

  const requests = {
    find: jest.fn((options: unknown) => {
      requestFindOptions.value = options;
      requestFindOptions.calls.push(options);
      const query = options as {
        where: {
          status: string;
          factoryId: number;
          estate?: { status: string; routeId: { value: number[] } };
        };
      };
      return Promise.resolve(
        requestRows.filter(
          (request) =>
            request.status === query.where.status &&
            request.factoryId === query.where.factoryId &&
            (!query.where.estate ||
              (request.estate.status === query.where.estate.status &&
                request.estate.routeId !== null &&
                query.where.estate.routeId.value.includes(
                  request.estate.routeId,
                ))),
        ),
      );
    }),
    manager: { transaction },
  };
  const assignments = { find: assignmentFind };
  const routeRows = [
    { id: 5, factoryId: 3, status: 'active' },
    { id: 6, factoryId: 3, status: 'active' },
    { id: 7, factoryId: 4, status: 'active' },
  ];
  const routes = {
    find: jest.fn((findOptions: unknown) => {
      const query = findOptions as {
        where: { factoryId: number; status: string };
      };
      return Promise.resolve(
        routeRows.filter(
          (route) =>
            route.factoryId === query.where.factoryId &&
            route.status === query.where.status,
        ),
      );
    }),
    findOne: jest.fn().mockResolvedValue({ id: 5 }),
  };
  const owners = {
    find: jest
      .fn()
      .mockResolvedValue([
        { id: 50, name: 'Owner One', contact: '0771234567' },
      ]),
  };
  const agents = { me: jest.fn().mockResolvedValue(currentAgent) };
  const routeResolver = {
    getAgentsForRoutes: jest.fn((routeIds: number[]) =>
      Promise.resolve(
        new Map(
          routeIds.map((routeId) => [
            routeId,
            { agentId: currentAgent.agentId },
          ]),
        ),
      ),
    ),
    getAgentForRoute: jest
      .fn()
      .mockResolvedValue({ agentId: currentAgent.agentId }),
  };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };

  const service = new CollectionRequestAgentService(
    requests as never,
    assignments as never,
    routes as never,
    owners as never,
    agents as never,
    routeResolver as never,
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
    verificationSave,
    evidenceSave,
    assignmentFind,
    transaction,
    routes,
    owners,
    agents,
    routeResolver,
    audit,
  };
}

describe('CollectionRequestAgentService', () => {
  it('lists an open request on the collector-resolved route without checking today’s schedule', async () => {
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
        factoryName: 'Factory 3',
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
    expect(h.requestFindOptions.value).toMatchObject({
      where: {
        status: 'open',
        factoryId: 3,
        estate: { status: 'active' },
      },
    });
  });

  it('does not list a request from another factory', async () => {
    const h = makeHarness({
      requestRows: [makeRequest(102, 7, 'open', 4)],
    });

    await expect(h.service.listPending(80, NOW)).resolves.toEqual([]);
    expect(h.routes.find).toHaveBeenCalledWith({
      where: { factoryId: 3, status: 'active' },
    });
  });

  it('does not list a request for an inactive estate', async () => {
    const h = makeHarness({
      requestRows: [makeRequest(102, 5, 'open', 3, 'inactive')],
    });

    await expect(h.service.listPending(80, NOW)).resolves.toEqual([]);
    expect(h.requestFindOptions.value).toMatchObject({
      where: { estate: { status: 'active' } },
    });
  });

  it('does not list a request whose own status is no longer open', async () => {
    const h = makeHarness({
      requestRows: [makeRequest(102, 5, 'accepted')],
    });

    await expect(h.service.listPending(80, NOW)).resolves.toEqual([]);
    expect(h.requestFindOptions.value).toMatchObject({
      where: { status: 'open' },
    });
  });

  it('does not list an open request that already has an active assignment', async () => {
    const h = makeHarness({
      assignmentRows: [{ requestId: 101, agentId: 9, status: 'accepted' }],
    });

    await expect(h.service.listPending(80, NOW)).resolves.toEqual([]);
  });

  it('does not list a request already rejected by this agent', async () => {
    const h = makeHarness({
      assignmentRows: [
        { requestId: 101, agentId: agent.agentId, status: 'rejected' },
      ],
    });

    await expect(h.service.listPending(80, NOW)).resolves.toEqual([]);
  });

  it('keeps a rejected request visible to another eligible collector', async () => {
    const otherAgent = { ...agent, agentId: 9, userId: 90 };
    const h = makeHarness({
      agent: otherAgent,
      assignmentRows: [
        { requestId: 101, agentId: agent.agentId, status: 'rejected' },
      ],
    });

    await expect(h.service.listPending(90, NOW)).resolves.toEqual([
      expect.objectContaining({ requestId: 101, status: 'pending' }),
    ]);
  });

  it('accepts without a scheduled-today check and atomically stores assignment and request status', async () => {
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
    expect(h.routeResolver.getAgentForRoute).toHaveBeenCalledWith(
      5,
      '2026-12-22',
    );
    expect(h.audit.record).toHaveBeenCalled();
  });

  it('persists a rejection reason without closing the request', async () => {
    const h = makeHarness();

    await expect(
      h.service.reject(80, 101, 'Road blocked', NOW),
    ).resolves.toMatchObject({
      requestId: 101,
      assignmentId: 701,
      requestStatus: 'open',
      assignmentStatus: 'rejected',
      rejectedAt: NOW.toISOString(),
      rejectionReason: 'Road blocked',
    });

    expect(h.assignmentCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: 101,
        agentId: agent.agentId,
        status: 'rejected',
        acceptedAt: null,
        rejectedAt: NOW,
        rejectionReason: 'Road blocked',
      }),
    );
    expect(h.firstRequest.status).toBe('open');
    expect(h.requestSave).not.toHaveBeenCalled();
    expect(h.routeResolver.getAgentForRoute).toHaveBeenCalledWith(
      5,
      '2026-12-22',
    );
    expect(h.audit.record).toHaveBeenCalled();
  });

  it('rejects an accepted assignment and reopens the request without cancellation data', async () => {
    const request = makeRequest(101, 5, 'accepted');
    const h = makeHarness({ requestRows: [request] });
    const assignment = {
      id: 701,
      requestId: 101,
      agentId: agent.agentId,
      status: 'accepted',
      acceptedAt: NOW,
      rejectedAt: null,
      rejectionReason: null,
      cancelledAt: null,
      cancellationReason: null,
    };
    h.assignmentFindOne.mockResolvedValueOnce(assignment);

    await expect(
      h.service.reject(80, 101, 'Road blocked', NOW),
    ).resolves.toMatchObject({
      requestId: 101,
      assignmentId: 701,
      requestStatus: 'open',
      assignmentStatus: 'rejected',
      rejectedAt: NOW.toISOString(),
      rejectionReason: 'Road blocked',
    });

    expect(h.requestFindOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 101 },
        lock: { mode: 'pessimistic_write' },
      }),
    );
    expect(h.assignmentFindOne).toHaveBeenCalledWith({
      where: { requestId: 101, agentId: agent.agentId },
      lock: { mode: 'pessimistic_write' },
    });
    expect(h.assignmentSave).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'rejected',
        acceptedAt: null,
        rejectedAt: NOW,
        rejectionReason: 'Road blocked',
      }),
    );
    expect(request).toMatchObject({
      status: 'open',
      cancelledAt: null,
      cancellationReason: null,
      cancelledByUserId: null,
    });
    expect(h.requestSave).toHaveBeenCalledWith(request);
    expect(h.audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'Rejected collection request',
        details: 'Road blocked',
      }),
    );

    await expect(h.service.listForAgent(80, NOW)).resolves.toEqual([
      expect.objectContaining({
        requestId: 101,
        status: 'rejected',
        rejectionReason: 'Road blocked',
        rejectedAt: NOW.toISOString(),
      }),
    ]);
  });

  it('allows another eligible collector to see a request rejected after acceptance', async () => {
    const request = makeRequest(101, 5, 'accepted');
    const h = makeHarness({ requestRows: [request] });
    h.assignmentFindOne.mockResolvedValueOnce({
      id: 701,
      requestId: 101,
      agentId: agent.agentId,
      status: 'accepted',
      acceptedAt: NOW,
    });

    await h.service.reject(80, 101, 'Road blocked', NOW);

    const otherAgent = { ...agent, agentId: 9, userId: 90 };
    h.agents.me.mockResolvedValue(otherAgent);
    h.routeResolver.getAgentsForRoutes.mockResolvedValue(
      new Map([
        [5, { agentId: otherAgent.agentId }],
        [6, { agentId: otherAgent.agentId }],
      ]),
    );

    await expect(h.service.listPending(90, NOW)).resolves.toEqual([
      expect.objectContaining({ requestId: 101, status: 'pending' }),
    ]);
  });

  it('requires an accepted assignment belonging to the rejecting collector', async () => {
    const request = makeRequest(101, 5, 'accepted');
    const h = makeHarness({ requestRows: [request] });
    h.assignmentFindOne.mockResolvedValueOnce(null);

    await expect(
      h.service.reject(80, 101, 'Road blocked', NOW),
    ).rejects.toThrow('This collection request is not assigned to you.');

    expect(request.status).toBe('accepted');
    expect(h.assignmentSave).not.toHaveBeenCalled();
    expect(h.requestSave).not.toHaveBeenCalled();
  });

  it('requires a non-blank rejection reason', async () => {
    const h = makeHarness();
    await expect(h.service.reject(80, 101, '   ', NOW)).rejects.toThrow(
      'A rejection reason is required.',
    );
    expect(h.assignmentSave).not.toHaveBeenCalled();
  });

  it('returns an accepted request with its saved owner and acceptance time', async () => {
    const h = makeHarness();
    await h.service.accept(80, 101, NOW);

    await expect(h.service.listForAgent(80, NOW)).resolves.toEqual([
      expect.objectContaining({
        requestId: 101,
        status: 'accepted',
        estateName: 'Estate 101',
        owner: 'Owner One',
        phone: '0771234567',
        estimatedWeight: 42.5,
        acceptedAt: NOW.toISOString(),
      }),
    ]);
  });

  it('returns a rejected request with the persisted reason after refresh', async () => {
    const h = makeHarness();
    await h.service.reject(80, 101, 'Road blocked — unsafe access', NOW);

    await expect(h.service.listForAgent(80, NOW)).resolves.toEqual([
      expect.objectContaining({
        requestId: 101,
        status: 'rejected',
        estateName: 'Estate 101',
        owner: 'Owner One',
        rejectionReason: 'Road blocked — unsafe access',
        rejectedAt: NOW.toISOString(),
      }),
    ]);
  });

  it('records a confirmed collection, owner verification, and photo evidence in one transaction', async () => {
    const request = makeRequest(101, 5, 'accepted');
    const h = makeHarness({ requestRows: [request] });
    const assignment = {
      id: 701,
      requestId: 101,
      agentId: agent.agentId,
      status: 'accepted',
      acceptedAt: NOW,
      collectedAt: null,
      collectedWeightKg: null,
    };
    h.assignmentFindOne.mockResolvedValue(assignment);

    await expect(
      h.service.collect(
        80,
        101,
        {
          weightKg: 42.5,
          ownerConfirmed: true,
          photoUri: 'file:///collection/tea.jpg',
        },
        NOW,
      ),
    ).resolves.toEqual({
      requestId: 101,
      assignmentId: 701,
      requestStatus: 'collected',
      assignmentStatus: 'collected',
      collectedAt: NOW.toISOString(),
      collectedWeightKg: '42.50',
    });

    expect(h.assignmentFindOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { requestId: 101, agentId: agent.agentId },
        lock: { mode: 'pessimistic_write' },
      }),
    );
    expect(h.assignmentSave).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'collected',
        collectedAt: NOW,
        collectedWeightKg: '42.50',
      }),
    );
    expect(request.status).toBe('collected');
    expect(h.requestSave).toHaveBeenCalledWith(request);
    expect(h.verificationSave).toHaveBeenCalledWith(
      expect.objectContaining({
        assignmentId: 701,
        verificationStage: 'collection',
        verificationMethod: 'in_app',
        verifiedByUserId: 50,
        verifiedWeightKg: '42.50',
        verifiedAt: NOW,
      }),
    );
    expect(h.evidenceSave).toHaveBeenCalledWith(
      expect.objectContaining({
        assignmentId: 701,
        uploadedByUserId: 80,
        evidenceType: 'agent_collection_photo',
        filePath: 'file:///collection/tea.jpg',
      }),
    );
    expect(h.audit.record).toHaveBeenCalled();
  });

  it('rejects invalid collection data before opening a transaction', async () => {
    const h = makeHarness();

    await expect(
      h.service.collect(
        80,
        101,
        {
          weightKg: 0,
          ownerConfirmed: true,
          photoUri: 'file:///collection/tea.jpg',
        },
        NOW,
      ),
    ).rejects.toThrow('Collected weight must be a positive number');

    expect(h.requestFindOne).not.toHaveBeenCalled();
    expect(h.verificationSave).not.toHaveBeenCalled();
    expect(h.evidenceSave).not.toHaveBeenCalled();
  });

  it('does not collect a request without the estate confirmation and photo', async () => {
    const h = makeHarness();

    await expect(
      h.service.collect(
        80,
        101,
        { weightKg: 10, ownerConfirmed: false, photoUri: '' },
        NOW,
      ),
    ).rejects.toThrow(
      'The estate must confirm the collected weight on this device.',
    );

    expect(h.requestFindOne).not.toHaveBeenCalled();
  });

  it('returns collected request state after a fresh agent list fetch', async () => {
    const collected = makeRequest(104, 5, 'collected');
    const h = makeHarness({
      requestRows: [collected],
      assignmentRows: [
        {
          requestId: 104,
          agentId: agent.agentId,
          status: 'collected',
          acceptedAt: NOW,
          collectedAt: NOW,
          collectedWeightKg: '46.25',
        },
      ],
    });

    await expect(h.service.listForAgent(80, NOW)).resolves.toEqual([
      expect.objectContaining({
        requestId: 104,
        status: 'collected',
        collectedAt: NOW.toISOString(),
        collectedWeightKg: '46.25',
      }),
    ]);
  });

  it('returns an estate-owner cancellation in the Cancelled history for the collector responsible that day', async () => {
    const cancelled = makeRequest(103, 5, 'cancelled');
    const h = makeHarness({
      requestRows: [cancelled],
      assignmentRows: [
        { requestId: 103, agentId: agent.agentId, status: 'cancelled' },
      ],
    });

    await expect(h.service.listForAgent(80, NOW)).resolves.toEqual([
      expect.objectContaining({
        requestId: 103,
        status: 'cancelled',
        estateName: 'Estate 103',
        owner: 'Owner One',
        cancellationReason: 'Tea is not ready',
        cancelledAt: NOW.toISOString(),
      }),
    ]);
    expect(h.assignmentFind).toHaveBeenCalledTimes(1);
  });

  it('does not show an owner-cancelled request to a different collector', async () => {
    const otherAgent = { ...agent, agentId: 9, userId: 90 };
    const h = makeHarness({
      agent: otherAgent,
      requestRows: [makeRequest(103, 5, 'cancelled')],
      assignmentRows: [
        { requestId: 103, agentId: agent.agentId, status: 'cancelled' },
      ],
    });

    await expect(h.service.listForAgent(90, NOW)).resolves.toEqual([]);
  });

  it('refuses a repeated rejection by the same agent', async () => {
    const h = makeHarness();
    h.assignmentFindOne.mockResolvedValueOnce({ status: 'rejected' });

    await expect(
      h.service.reject(80, 101, 'Road blocked', NOW),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(h.assignmentSave).not.toHaveBeenCalled();
  });

  it('allows another eligible collector to accept a request rejected by someone else', async () => {
    const otherAgent = { ...agent, agentId: 9, userId: 90 };
    const h = makeHarness({
      agent: otherAgent,
      assignmentRows: [
        { requestId: 101, agentId: agent.agentId, status: 'rejected' },
      ],
    });

    await expect(h.service.accept(90, 101, NOW)).resolves.toMatchObject({
      requestStatus: 'accepted',
      assignmentStatus: 'accepted',
    });
    expect(h.assignmentFindOne).toHaveBeenNthCalledWith(1, {
      where: {
        requestId: 101,
        agentId: otherAgent.agentId,
        status: 'rejected',
      },
    });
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
