import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { EstateEmployee } from '../users/estate-employee.entity';
import { EstateEntity } from '../estates/estate.entity';
import {
  buildPluckingHarness,
  managerA,
  managerC,
  managerNone,
  ownerA,
  ownerB,
} from './testing/plucking-harness';

describe('PluckingAccessService: who reaches an estate (#219/#220)', () => {
  let h: ReturnType<typeof buildPluckingHarness>;
  beforeEach(() => {
    h = buildPluckingHarness();
  });

  it('an owner reaches each estate they own, and no other (404)', async () => {
    expect((await h.access.forEstate(ownerA, 1)).role).toBe('owner');
    expect((await h.access.forEstate(ownerA, 2)).estate.name).toBe(
      'Second Hill',
    );
    await expect(h.access.forEstate(ownerA, 3)).rejects.toThrow(
      NotFoundException,
    );
    await expect(h.access.forEstate(ownerB, 1)).rejects.toThrow(
      NotFoundException,
    );
    await expect(h.access.forEstate(ownerA, 999)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('a manager reaches only the estate they manage now (404 for others)', async () => {
    const a = await h.access.forEstate(managerA, 1);
    expect(a).toMatchObject({ role: 'manager', managerId: 5, userId: 500 });
    await expect(h.access.forEstate(managerA, 2)).rejects.toThrow(
      NotFoundException,
    );
    await expect(h.access.forEstate(managerA, 3)).rejects.toThrow(
      NotFoundException,
    );
    await expect(h.access.forEstate(managerC, 1)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('a manager with no estate gets 403', async () => {
    await expect(h.access.forEstate(managerNone, 2)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('an inactive manager profile reaches nothing', async () => {
    const row = h.t.employees.rows.find((e) => e.id === 50)!;
    row.is_active = false;
    await expect(h.access.forEstate(managerA, 1)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it("when the estate names a different manager, the old manager's link no longer counts (404)", async () => {
    h.db.table(EstateEntity).rows.find((e) => e.id === 1)!.managerId = 99;
    await expect(h.access.forEstate(managerA, 1)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('a plucker row never counts as a manager', async () => {
    h.db.table(EstateEmployee).rows.find((e) => e.id === 50)!.role =
      'plucking_employee';
    await expect(h.access.forEstate(managerA, 1)).rejects.toThrow(
      ForbiddenException,
    );
  });
});
