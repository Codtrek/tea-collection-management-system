import { ConflictException, NotFoundException } from '@nestjs/common';
import { CollectionRequestAgentService } from './collection-request-agent.service';
import type { CollectionRequestEntity } from './tea-collection-request.entity';

/**
 * Multi-factory separation (F3): another factory's collection request is 404 before any state
 * check, so its status is never revealed. The agent's own factory keeps the #234 answers.
 */
const NOW = new Date('2026-12-22T04:00:00.000Z');
const agentOfFactory3 = {
  agentId: 8,
  employeeId: 'EMP-0008',
  hrEmployeeId: 8,
  userId: 80,
  name: 'Collector One',
  factoryId: 3,
  isAvailable: true,
};

function serviceWith(request: Partial<CollectionRequestEntity>) {
  const save = jest.fn();
  const manager = {
    getRepository: () => ({
      findOne: jest.fn().mockResolvedValue({
        estate: { id: 150, routeId: 5, status: 'active' },
        ...request,
      }),
      save,
      create: jest.fn(),
    }),
  };
  const service = new CollectionRequestAgentService(
    {
      manager: { transaction: (fn: (m: unknown) => unknown) => fn(manager) },
    } as never,
    {} as never,
    { findOne: jest.fn().mockResolvedValue({ id: 5 }) } as never,
    {} as never,
    { me: jest.fn().mockResolvedValue(agentOfFactory3) } as never,
    {
      getAgentForRoute: jest.fn().mockResolvedValue({ agentId: 8 }),
    } as never,
    { record: jest.fn() } as never,
  );
  return { service, save };
}

describe('collection requests are separated by factory (F3)', () => {
  it.each(['open', 'accepted', 'cancelled'] as const)(
    "another factory's %s request is 404 for accept and reject, and nothing is saved",
    async (status) => {
      const { service, save } = serviceWith({ id: 51, factoryId: 4, status });
      await expect(service.accept(80, 51, NOW)).rejects.toThrow(
        new NotFoundException('Collection request not found.'),
      );
      await expect(service.reject(80, 51, 'Too far', NOW)).rejects.toThrow(
        new NotFoundException('Collection request not found.'),
      );
      expect(save).not.toHaveBeenCalled();
    },
  );

  it("the agent's own factory still gets 409 for a request that isn't pending (#234)", async () => {
    const { service } = serviceWith({
      id: 52,
      factoryId: 3,
      status: 'accepted',
    });
    await expect(service.accept(80, 52, NOW)).rejects.toThrow(
      new ConflictException('This collection request is no longer pending.'),
    );
  });
});
