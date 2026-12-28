import type { Repository } from 'typeorm';
import type { GradeRateEntity } from '../admin/grade-rate.entity';
import { FakeRepository } from '../dispatch/testing/fake-repository';
import type { Factory } from '../users/factory.entity';
import { FactoryDirectoryService } from './factory-directory.service';

const rate = (
  id: string,
  effectiveDate: string,
  superRate: string,
  cancelledAt: Date | null = null,
  factoryId = 1,
) =>
  ({
    id,
    effectiveDate,
    superRate,
    normalRate: '180.00',
    setBy: 'A. Bandara',
    reason: null,
    cancelledAt,
    factoryId,
  }) as unknown as GradeRateEntity;

describe('FactoryDirectoryService (Multi-Factory-Addendum §3)', () => {
  const factories = new FakeRepository<Factory>().seed(
    {
      id: 1,
      name: 'Tea King',
      location: 'Kandy',
      status: 'active',
      contactPhone: '0812223344',
      contactEmail: 'office@teaking.lk',
      acceptingNewSuppliers: true,
    },
    {
      id: 2,
      name: 'Closed Co',
      location: 'Galle',
      status: 'inactive',
      contactPhone: null,
      contactEmail: null,
      acceptingNewSuppliers: true,
    },
    {
      id: 3,
      name: 'Hill Brew',
      location: null,
      status: 'active',
      contactPhone: null,
      contactEmail: null,
      acceptingNewSuppliers: false,
    },
  );

  const service = (rates: GradeRateEntity[]) =>
    new FactoryDirectoryService(
      factories as unknown as Repository<Factory>,
      new FakeRepository<GradeRateEntity>().seed(
        ...rates,
      ) as unknown as Repository<GradeRateEntity>,
    );

  it('lists active factories only, by name, with the rate in force today', async () => {
    const list = await service([
      rate('GR-1', '2026-10-01', '200.00'),
      rate('GR-2', '2026-12-01', '215.00'),
      rate('GR-3', '2026-12-05', '230.00', new Date()), // cancelled
      rate('GR-4', '2027-01-01', '240.00'), // scheduled
    ]).list(new Date('2026-12-10T06:00:00Z'));
    expect(list.map((f) => f.name)).toEqual(['Hill Brew', 'Tea King']);
    expect(list[1]).toEqual({
      id: 1,
      name: 'Tea King',
      area: 'Kandy',
      contactPhone: '0812223344',
      contactEmail: 'office@teaking.lk',
      acceptingNewSuppliers: true,
      rates: { super: 215, normal: 180, effectiveDate: '2026-12-01' },
    });
    // listed, but the app disables its request button
    expect(list[0].acceptingNewSuppliers).toBe(false);
    // its leaf price was never set: no rate, never Tea King's (M2)
    expect(list[0].rates).toBeNull();
  });

  it('no rate in force yet: rates is null', async () => {
    const list = await service([rate('GR-9', '2027-01-01', '240.00')]).list(
      new Date('2026-12-10T06:00:00Z'),
    );
    expect(list[0].rates).toBeNull();
  });
});
