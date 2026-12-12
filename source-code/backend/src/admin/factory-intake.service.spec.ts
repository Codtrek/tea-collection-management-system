import { ForbiddenException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import type { AuditService } from '../audit/audit.service';
import { FakeRepository } from '../dispatch/testing/fake-repository';
import type { Factory } from '../users/factory.entity';
import type { Actor } from './admin.service';
import { FactoryIntakeService } from './factory-intake.service';

describe('FactoryIntakeService — Factory Setup\'s "Accepting new suppliers"', () => {
  let factories: FakeRepository<Factory>;
  let record: jest.Mock;
  let service: FactoryIntakeService;
  const admin: Actor = {
    name: 'A. Bandara',
    role: 'Administrator',
    sub: 1,
    factoryId: 1,
  };

  beforeEach(() => {
    factories = new FakeRepository<Factory>().seed(
      {
        id: 1,
        name: 'Tea King',
        location: 'Kandy',
        status: 'active',
        contactPhone: null,
        contactEmail: null,
        acceptingNewSuppliers: true,
      },
      {
        id: 2,
        name: 'Hill Brew',
        location: null,
        status: 'active',
        contactPhone: null,
        contactEmail: null,
        acceptingNewSuppliers: true,
      },
    );
    record = jest.fn().mockResolvedValue(undefined);
    service = new FactoryIntakeService(
      factories as unknown as Repository<Factory>,
      { record } as unknown as AuditService,
    );
  });

  it('the Administrator switches their own factory off, audited; the other factory is untouched', async () => {
    await expect(service.set(admin, false)).resolves.toEqual({
      factoryId: 1,
      name: 'Tea King',
      acceptingNewSuppliers: false,
    });
    expect(factories.rows[1].acceptingNewSuppliers).toBe(true);
    expect(record).toHaveBeenCalledWith(
      admin,
      expect.objectContaining({
        action: 'Stopped accepting new suppliers',
        module: 'Administration',
        before: { acceptingNewSuppliers: true },
        after: { acceptingNewSuppliers: false },
      }),
    );
  });

  it('no change, no audit row', async () => {
    await service.set(admin, true);
    expect(record).not.toHaveBeenCalled();
  });

  it('Officers and Managers cannot change it', async () => {
    for (const role of ['Officer', 'Manager'] as const) {
      await expect(
        service.set({ ...admin, role }, false),
      ).rejects.toBeInstanceOf(ForbiddenException);
    }
    expect(factories.rows[0].acceptingNewSuppliers).toBe(true);
  });

  it("a login with no factory can't read or change it", async () => {
    await expect(
      service.get({ ...admin, factoryId: undefined }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
