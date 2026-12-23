import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import type { EntityManager, Repository } from 'typeorm';
import type { EstateMembershipEntity } from '../../estates/estate-membership.entity';
import type { EstateEntity } from '../../estates/estate.entity';
import { CollectionRequestService } from './collection-request.service';
import type { CollectionRequestEntity } from './tea-collection-request.entity';
import { CollectionRequestEntity as CollectionRequestEntityClass } from './tea-collection-request.entity';
import { CollectionRequestAssignmentEntity } from './tea-collection-request-assignment.entity';
import type { User } from '../../users/user.entity';

function makeRequest(
  overrides: Partial<CollectionRequestEntity> = {},
): CollectionRequestEntity {
  return {
    id: 12,
    estateId: 7,
    estate: { routeId: 5 } as EstateEntity,
    factoryId: 3,
    factory: null,
    pluckingReportId: null,
    pluckingReport: null,
    requestedByUserId: 32,
    requestedBy: { id: 32 } as User,
    teaWeightKg: null,
    notes: null,
    status: 'open',
    createdAt: new Date('2026-12-26T08:00:00.000Z'),
    updatedAt: new Date('2026-12-26T08:00:00.000Z'),
    cancelledAt: null,
    cancellationReason: null,
    cancelledByUserId: null,
    cancelledBy: null,
    assignments: [],
    ...overrides,
  };
}

describe('CollectionRequestService', () => {
  const estateQuery = {
    select: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    innerJoin: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    getExists: jest.fn(),
  };
  const save = jest.fn();
  const txFindRequest = jest.fn();
  const txSaveRequest = jest.fn();
  const txSaveAssignment = jest.fn();
  const manager = {
    getRepository: jest.fn((entity) =>
      entity === CollectionRequestEntityClass
        ? { findOne: txFindRequest, save: txSaveRequest }
        : { save: txSaveAssignment },
    ),
  };
  const transaction = jest.fn(
    (callback: (manager: EntityManager) => Promise<unknown>) =>
      callback(manager as unknown as EntityManager),
  );
  const requestQuery = jest.fn();
  /** estate 7 is an approved supplier of factory 3 unless a test says otherwise */
  const findLinks = jest.fn();
  const service = new CollectionRequestService(
    {
      save,
      manager: { transaction },
      createQueryBuilder: requestQuery,
    } as unknown as Repository<CollectionRequestEntity>,
    {
      createQueryBuilder: jest.fn().mockReturnValue(estateQuery),
    } as unknown as Repository<EstateEntity>,
    { find: findLinks } as unknown as Repository<EstateMembershipEntity>,
    {
      getAgentForRoute: jest.fn().mockResolvedValue({ agentId: 88 }),
    } as never,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    jest.restoreAllMocks();
    findLinks.mockResolvedValue([
      { estateId: 7, factoryId: 3, status: 'approved' },
    ]);
  });

  it('creates an open request for the owner of the estate', async () => {
    estateQuery.getExists.mockResolvedValueOnce(true);
    const fields = {
      estateId: 7,
      factoryId: 3,
      requestedByUserId: 12,
      teaWeightKg: null,
      notes: 'Ready for pickup',
      status: 'open',
    };
    const request = { id: 1, ...fields };
    save.mockResolvedValueOnce(request);

    await expect(
      service.create(
        { estateId: 7, notes: ' Ready for pickup ' },
        12,
        'Estate Owner',
      ),
    ).resolves.toEqual(request);
    expect(save).toHaveBeenCalledWith(fields);
  });

  it('accepts the assigned estate manager and defaults notes to null', async () => {
    estateQuery.getExists.mockResolvedValueOnce(true);

    await service.create({ estateId: 7 }, 12, 'Estate Manager');

    expect(estateQuery.andWhere).toHaveBeenCalledWith(
      'employee.user_id = :userId',
      {
        userId: 12,
      },
    );
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ notes: null }));
  });

  it('persists a trimmed note and returns it with the created request', async () => {
    estateQuery.getExists.mockResolvedValueOnce(true);
    const request = {
      id: 9,
      estateId: 7,
      factoryId: 3,
      requestedByUserId: 12,
      teaWeightKg: null,
      notes: 'Please collect after 10 AM.',
      status: 'open',
    };
    save.mockResolvedValueOnce(request);

    await expect(
      service.create(
        { estateId: 7, notes: '  Please collect after 10 AM.  ' },
        12,
        'Estate Owner',
      ),
    ).resolves.toEqual(
      expect.objectContaining({ notes: 'Please collect after 10 AM.' }),
    );
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ notes: 'Please collect after 10 AM.' }),
    );
  });

  it('stores an empty optional note as null', async () => {
    estateQuery.getExists.mockResolvedValueOnce(true);

    await service.create({ estateId: 7, notes: '   ' }, 12, 'Estate Owner');

    expect(save).toHaveBeenCalledWith(expect.objectContaining({ notes: null }));
  });

  it('rejects requests for an estate the caller does not own or manage', async () => {
    estateQuery.getExists.mockResolvedValueOnce(false);

    await expect(
      service.create({ estateId: 7 }, 12, 'Estate Owner'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(save).not.toHaveBeenCalled();
  });

  it('refuses an estate no factory has approved yet (Multi-Factory-Addendum §4)', async () => {
    estateQuery.getExists.mockResolvedValueOnce(true);
    findLinks.mockResolvedValueOnce([]);

    await expect(
      service.create({ estateId: 7 }, 12, 'Estate Owner'),
    ).rejects.toThrow("This estate isn't linked to a factory yet.");
    expect(save).not.toHaveBeenCalled();
  });

  it("names the estate's one approved factory and keeps the owner's weight estimate", async () => {
    estateQuery.getExists.mockResolvedValueOnce(true);

    await service.create(
      { estateId: 7, teaWeightKg: 42.5 },
      12,
      'Estate Owner',
    );

    expect(findLinks).toHaveBeenCalledWith({
      where: { estateId: 7, status: 'approved' },
    });
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ factoryId: 3, teaWeightKg: '42.50' }),
    );
  });

  it('accepts a chosen factory only if the estate supplies it', async () => {
    estateQuery.getExists.mockResolvedValue(true);
    findLinks.mockResolvedValue([
      { estateId: 7, factoryId: 3, status: 'approved' },
      { estateId: 7, factoryId: 4, status: 'approved' },
    ]);

    await service.create({ estateId: 7, factoryId: 4 }, 12, 'Estate Owner');
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ factoryId: 4 }),
    );

    await expect(
      service.create({ estateId: 7, factoryId: 9 }, 12, 'Estate Owner'),
    ).rejects.toThrow(
      new ConflictException("This estate doesn't supply that factory."),
    );
    estateQuery.getExists.mockReset();
  });

  it('asks which factory when the estate supplies several and none was chosen', async () => {
    estateQuery.getExists.mockResolvedValueOnce(true);
    findLinks.mockResolvedValueOnce([
      { estateId: 7, factoryId: 3, status: 'approved' },
      { estateId: 7, factoryId: 4, status: 'approved' },
    ]);

    await expect(
      service.create({ estateId: 7 }, 12, 'Estate Owner'),
    ).rejects.toThrow(
      new BadRequestException('Choose which factory should collect.'),
    );
    expect(save).not.toHaveBeenCalled();
  });

  it('rejects factory staff', async () => {
    await expect(
      service.create({ estateId: 7 }, 12, 'Manager'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(save).not.toHaveBeenCalled();
  });

  it('moving a pending request to an estate no factory has approved is refused before any write', async () => {
    estateQuery.getExists.mockResolvedValueOnce(true); // the owner owns the destination
    findLinks.mockResolvedValueOnce([]);

    await expect(
      service.updatePending(1, { estateId: 8 }, 12, 'Estate Owner'),
    ).rejects.toThrow("This estate isn't linked to a factory yet.");
    expect(requestQuery).not.toHaveBeenCalled();
  });

  it('cancels an owned pending request with the reason, timestamp, and owner user id', async () => {
    const now = new Date('2026-12-26T08:00:00.000Z');
    const request = {
      id: 12,
      status: 'open',
      estate: { routeId: 5 },
    } as CollectionRequestEntity;
    jest.spyOn(service, 'getOne').mockResolvedValue(request);
    txFindRequest.mockResolvedValueOnce(request);
    txSaveRequest.mockImplementationOnce((value) => Promise.resolve(value));

    await expect(
      service.cancelPending(12, 'Tea is not ready', 32, 'Estate Owner', now),
    ).resolves.toEqual({
      id: 12,
      status: 'cancelled',
      cancelledAt: now.toISOString(),
      cancellationReason: 'Tea is not ready',
      cancelledByUserId: 32,
    });

    expect(txFindRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 12 },
        lock: { mode: 'pessimistic_write' },
      }),
    );
    expect(txSaveRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'cancelled',
        cancelledAt: now,
        cancellationReason: 'Tea is not ready',
        cancelledByUserId: 32,
      }),
    );
    expect(txSaveAssignment).toHaveBeenCalledWith({
      requestId: 12,
      agentId: 88,
      status: 'cancelled',
      acceptedAt: null,
      rejectedAt: null,
      cancelledAt: now,
      cancellationReason: 'Tea is not ready',
    });
    expect(manager.getRepository).toHaveBeenCalledWith(
      CollectionRequestAssignmentEntity,
    );
  });

  it('requires a non-blank cancellation reason and only allows Estate Owners to cancel', async () => {
    await expect(
      service.cancelPending(12, '  ', 32, 'Estate Owner'),
    ).rejects.toThrow('A cancellation reason is required.');
    await expect(
      service.cancelPending(12, 'No longer needed', 32, 'Estate Manager'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(transaction).not.toHaveBeenCalled();
  });

  it('does not overwrite a request that stopped being pending before cancellation', async () => {
    jest.spyOn(service, 'getOne').mockResolvedValue(makeRequest());
    txFindRequest.mockResolvedValueOnce({
      ...makeRequest(),
      status: 'accepted',
    });

    await expect(
      service.cancelPending(12, 'No longer needed', 32, 'Estate Owner'),
    ).rejects.toThrow('Only pending collection requests can be cancelled.');
    expect(txSaveRequest).not.toHaveBeenCalled();
  });
});
