import { NotFoundException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import type { RolePermissionEntity } from '../admin/role-permission.entity';
import type { AdvanceLimitVerdict } from '../advances/advance-limits';
import type { AdvanceRecoveryEntity } from './advance-recovery.entity';
import type { AdvancePlanService } from './advance-plan.service';
import { AdvanceViewService } from './advance-view.service';
import type { EmployeeEntity } from './employee.entity';
import type { EmployeeRoutesService } from './employee-routes.service';
import type { Actor, EmployeesService } from './employees.service';
import type { SalaryAdvanceEntity } from './salary-advance.entity';

/*
 * The advance detail's `limitCheck` (System Settings Part 2 PR 2): a Pending request is checked
 * again with today's numbers, and the result is shown to whoever may approve it — and only to
 * them. A view-only user gets null (no banner).
 */
describe('AdvanceViewService.detail — limitCheck by the viewer’s level', () => {
  const refusal: AdvanceLimitVerdict = {
    ok: false,
    limitRs: 38250,
    limitText: null,
    refusal: {
      rule: 'cap',
      message:
        'Over the limit: limit is Rs. 38,250, 50% of last processed gross Rs. 76,500 (June 2026).',
    },
  };
  const entity = (status: string) =>
    ({
      id: 'EMP-ADV-0300',
      factoryId: 1,
      employeeId: 2,
      amount: '45000.00',
      status,
      dateRequested: '2026-12-01',
      requestedByUserId: 9,
      installmentAmount: '45000.00',
      installmentMonths: 1,
      startPeriod: 'January 2027',
    }) as SalaryAdvanceEntity;
  // the default matrix for `advances`
  const matrix: Record<string, string> = {
    Administrator: 'approve',
    Officer: 'approve',
    Manager: 'view',
  };

  const build = (status = 'Pending') => {
    const salaryLimitVerdict = jest.fn().mockResolvedValue(refusal);
    const service = new AdvanceViewService(
      {
        // honours the factory in `where`, like the table
        find: (o?: { where?: { factoryId?: number } }) =>
          Promise.resolve(
            [entity(status)].filter(
              (e) =>
                o?.where?.factoryId === undefined ||
                e.factoryId === o.where.factoryId,
            ),
          ),
      } as unknown as Repository<SalaryAdvanceEntity>,
      {
        find: () => Promise.resolve([]),
      } as unknown as Repository<AdvanceRecoveryEntity>,
      {
        find: () => Promise.resolve([{ id: 2, role: 'Machine Operator' }]),
        findOne: () => Promise.resolve({ id: 2, nic: '199012345678' }),
      } as unknown as Repository<EmployeeEntity>,
      {
        salaryLimitVerdict,
        toPublicAdvance: (a: SalaryAdvanceEntity) => ({
          id: a.id,
          employeeId: 'EMP-0002',
          amount: Number(a.amount),
          status: a.status,
          dateRequested: a.dateRequested,
          plan: { installment: 45000, months: 1, startPeriod: 'January 2027' },
        }),
      } as unknown as EmployeesService,
      {
        routesByEmployee: () => Promise.resolve(new Map()),
      } as unknown as EmployeeRoutesService,
      {
        reschedules: () => Promise.resolve([]),
      } as unknown as AdvancePlanService,
      {
        findOne: ({ where }: { where: { role: string; module: string } }) =>
          Promise.resolve(
            where.module === 'advances' && matrix[where.role]
              ? { level: matrix[where.role] }
              : null,
          ),
      } as unknown as Repository<RolePermissionEntity>,
    );
    return { service, salaryLimitVerdict };
  };
  const as = (role: string, factoryId = 1): Actor =>
    ({ name: role, role, sub: 1, factoryId }) as Actor;

  it("another factory's advance is 404, the same as a missing one (F4)", async () => {
    const { service, salaryLimitVerdict } = build();
    await expect(
      service.detail('EMP-ADV-0300', as('Officer', 2)),
    ).rejects.toThrow(
      new NotFoundException('No advance request "EMP-ADV-0300".'),
    );
    expect(salaryLimitVerdict).not.toHaveBeenCalled();
  });

  it('an approver (Officer, Administrator) gets the refusal, checked without the request itself', async () => {
    const { service, salaryLimitVerdict } = build();
    for (const role of ['Officer', 'Administrator']) {
      const d = await service.detail('EMP-ADV-0300', as(role));
      expect(d.limitCheck).toEqual(refusal);
    }
    expect(salaryLimitVerdict).toHaveBeenCalledWith(2, {
      amountRs: 45000,
      excludeAdvanceId: 'EMP-ADV-0300',
    });
  });

  it('a view-only user (Manager) gets null — no banner, and the check isn’t run', async () => {
    const { service, salaryLimitVerdict } = build();
    const d = await service.detail('EMP-ADV-0300', as('Manager'));
    expect(d.limitCheck).toBeNull();
    expect(salaryLimitVerdict).not.toHaveBeenCalled();
  });

  it('a role with no row counts as none', async () => {
    const { service } = build();
    const d = await service.detail('EMP-ADV-0300', as('ReceivingOfficer'));
    expect(d.limitCheck).toBeNull();
  });

  it('only Pending requests are checked', async () => {
    const { service, salaryLimitVerdict } = build('Approved');
    const d = await service.detail('EMP-ADV-0300', as('Officer'));
    expect(d.limitCheck).toBeNull();
    expect(salaryLimitVerdict).not.toHaveBeenCalled();
  });
});
