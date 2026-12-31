import { ForbiddenException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import type { RolePermissionEntity } from '../admin/role-permission.entity';
import { DispatchAccessService } from './dispatch-access.service';
import { FakeRepository } from './testing/fake-repository';

/** Each factory has its own permission matrix (F8a): only the caller's factory's row counts. */
describe('DispatchAccessService — each factory its own matrix (F8a)', () => {
  const build = () => {
    const perms = new FakeRepository<RolePermissionEntity>(null).seed(
      { factoryId: 1, role: 'Officer', module: 'dispatch', level: 'edit' },
      { factoryId: 2, role: 'Officer', module: 'dispatch', level: 'none' },
      { factoryId: 2, role: 'Officer', module: 'payroll', level: 'approve' },
    );
    return {
      perms,
      access: new DispatchAccessService(
        perms as unknown as Repository<RolePermissionEntity>,
      ),
    };
  };

  it("reads the caller's own factory's row", async () => {
    const { access } = build();
    expect(await access.levelFor({ role: 'Officer', factoryId: 1 })).toBe(
      'edit',
    );
    expect(await access.levelFor({ role: 'Officer', factoryId: 2 })).toBe(
      'none',
    );
    // factory 2's payroll grant is not factory 1's
    expect(
      await access.levelFor({ role: 'Officer', factoryId: 1 }, 'payroll'),
    ).toBe('none');
  });

  it("another factory's change never opens or closes this factory's gate", async () => {
    const { access, perms } = build();
    const rowOf2 = perms.rows.find(
      (r) => r.factoryId === 2 && r.module === 'dispatch',
    )!;
    rowOf2.level = 'approve';
    await expect(
      access.require({ role: 'Officer', factoryId: 1 }, 'approve', 'approve'),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      access.require({ role: 'Officer', factoryId: 2 }, 'approve', 'approve'),
    ).resolves.toBeUndefined();
  });

  it('without a factory nothing is granted, and the matrix is not read', async () => {
    const { access, perms } = build();
    const findOne = jest.spyOn(perms, 'findOne');
    expect(await access.levelFor({ role: 'Officer' })).toBe('none');
    expect(await access.levelFor({ role: 'Officer', factoryId: null })).toBe(
      'none',
    );
    expect(findOne).not.toHaveBeenCalled();
  });
});
