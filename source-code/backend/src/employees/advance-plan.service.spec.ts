import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { Repository } from 'typeorm';
import type { AuditService } from '../audit/audit.service';
import { inboxWorld } from '../inbox/testing/inbox-fakes';
import { attachSerialTx, atTheSameMoment } from '../testing/tx-fakes';
import { AdvancePlanService } from './advance-plan.service';
import { AdvanceRecoveryEntity } from './advance-recovery.entity';
import { AdvanceRescheduleEntity } from './advance-reschedule.entity';
import { projectSchedule } from './advance-schedule';
import { EmployeeEntity } from './employee.entity';
import type { Actor, EmployeesService } from './employees.service';
import {
  DEFAULT_PAYROLL_SETTINGS,
  type PayrollSettingsService,
} from './payroll-settings.service';
import { SalaryAdvanceEntity } from './salary-advance.entity';

/** Like a table: reads hand out copies, and only `save` changes what is stored. */
class Fake<T extends { id: string | number }> {
  rows: T[] = [];
  private seq = 0;
  find(): Promise<T[]> {
    return Promise.resolve(this.rows.map((r) => ({ ...r })));
  }
  /** Every field of `where` must match (the factory check included). */
  findOne({ where }: { where: Partial<T> }): Promise<T | null> {
    const entries = Object.entries(where) as [keyof T, unknown][];
    const row = this.rows.find((r) => entries.every(([k, v]) => r[k] === v));
    return Promise.resolve(row ? { ...row } : null);
  }
  create(p: Partial<T>): T {
    return { createdAt: new Date(), ...p } as unknown as T;
  }
  save(r: T): Promise<T> {
    if (r.id === undefined) (r as { id: number }).id = ++this.seq;
    const i = this.rows.findIndex((x) => x.id === r.id);
    if (i >= 0) this.rows[i] = { ...r };
    else this.rows.push({ ...r });
    return Promise.resolve(r);
  }
}

describe('AdvancePlanService — reschedule and early repayment', () => {
  const officer: Actor = {
    name: 'S. Fernando',
    role: 'Officer',
    sub: 2,
    factoryId: 1,
  };
  const admin: Actor = {
    name: 'A. Bandara',
    role: 'Administrator',
    sub: 1,
    factoryId: 1,
  };
  /** the same permissions, in another factory */
  const officerB: Actor = { ...officer, sub: 22, factoryId: 2 };
  const adminB: Actor = { ...admin, sub: 21, factoryId: 2 };
  let advances: Fake<SalaryAdvanceEntity>;
  let recoveries: Fake<AdvanceRecoveryEntity>;
  let reschedules: Fake<AdvanceRescheduleEntity>;
  let world: ReturnType<typeof inboxWorld>;
  let service: AdvancePlanService;
  let audit: jest.Mock;

  const processed = (period: string, amount: number) =>
    ({
      id: undefined,
      advanceId: 'A1',
      kind: 'payroll',
      period,
      status: 'recovered',
      plannedAmount: String(amount),
      amount: String(amount),
    }) as unknown as AdvanceRecoveryEntity;

  beforeEach(() => {
    advances = new Fake();
    recoveries = new Fake();
    reschedules = new Fake();
    const employees = new Fake<EmployeeEntity>();
    void employees.save({ id: 1, nic: '199012345678' } as EmployeeEntity);
    void advances.save({
      id: 'A1',
      factoryId: 1,
      employeeId: 1,
      employeeName: 'K. Perera',
      amount: '20000',
      status: 'Approved',
      deducted: false,
      installmentAmount: '5000',
      installmentMonths: 4,
      startPeriod: 'December 2026',
    } as SalaryAdvanceEntity);
    void recoveries.save(processed('December 2026', 5000));
    // the officer (who asks) and the administrator (who decides), both in factory 1
    world = inboxWorld({
      people: [
        { id: 2, role: 'factory_officer', factoryId: 1 },
        { id: 1, role: 'factory_admin', factoryId: 1 },
      ],
    });
    attachSerialTx([
      [EmployeeEntity, employees],
      [SalaryAdvanceEntity, advances],
      [AdvanceRecoveryEntity, recoveries],
      [AdvanceRescheduleEntity, reschedules],
      ...world.entries,
    ]);
    audit = jest.fn().mockResolvedValue(undefined);
    service = new AdvancePlanService(
      advances as unknown as Repository<SalaryAdvanceEntity>,
      recoveries as unknown as Repository<AdvanceRecoveryEntity>,
      reschedules as unknown as Repository<AdvanceRescheduleEntity>,
      employees as unknown as Repository<EmployeeEntity>,
      {
        toPublicAdvance: (a: SalaryAdvanceEntity) => a,
      } as unknown as EmployeesService,
      {
        get: () => Promise.resolve({ ...DEFAULT_PAYROLL_SETTINGS }),
      } as unknown as PayrollSettingsService,
      // money decisions write their audit row fail-closed, inside the transaction
      { record: audit, recordOrThrow: audit } as unknown as AuditService,
    );
  });

  const scheduleNow = async () => {
    const a = advances.rows[0];
    return projectSchedule(
      {
        amount: 20000,
        installment: Number(a.installmentAmount),
        startPeriod: a.startPeriod!,
      },
      await recoveries.find(),
    );
  };

  it('a reschedule needs someone else to approve it, and never changes a processed month', async () => {
    const r = await service.requestReschedule(
      'A1',
      { installmentAmount: 2500, startMonth: '2027-02', note: 'Hardship' },
      officer,
    );
    expect(r.status).toBe('Pending');
    await expect(
      service.decideReschedule('A1', r.id, { decision: 'approve' }, officer),
    ).rejects.toThrow(/someone else must approve/);

    await service.decideReschedule('A1', r.id, { decision: 'approve' }, admin);
    const p = await scheduleNow();
    expect(p.months[0]).toMatchObject({
      period: 'December 2026',
      deducted: 5000,
      status: 'Deducted',
    });
    expect(p.months.slice(1).map((m) => [m.period, m.planned])).toEqual([
      ['February 2027', 2500],
      ['March 2027', 2500],
      ['April 2027', 2500],
      ['May 2027', 2500],
      ['June 2027', 2500],
      ['July 2027', 2500],
    ]);
  });

  it('the decision reaches the person who asked, in their factory — and nobody else', async () => {
    const r = await service.requestReschedule(
      'A1',
      { installmentAmount: 2500, startMonth: '2027-02', note: 'Hardship' },
      officer,
    );
    await service.decideReschedule(
      'A1',
      r.id,
      { decision: 'reject', reason: 'Too long' },
      admin,
    );
    expect(world.notifications.rows).toEqual([
      expect.objectContaining({
        userId: 2,
        factoryId: 1,
        type: 'advance_reschedule_decided',
        title: 'Advance reschedule rejected — K. Perera',
        body: 'Rejected by A. Bandara: Too long',
        isRead: false,
        referenceType: 'salary_advance',
        referenceKey: 'A1',
      }),
    ]);
  });

  it('a decision that fails leaves no inbox item, and one that can’t be told is not made', async () => {
    const r = await service.requestReschedule(
      'A1',
      { installmentAmount: 2500, startMonth: '2027-02', note: 'Hardship' },
      officer,
    );
    // the decision's own write fails: nothing is told, and the new plan is rolled back too
    const save = jest
      .spyOn(reschedules, 'save')
      .mockRejectedValueOnce(new Error('connection lost'));
    await expect(
      service.decideReschedule('A1', r.id, { decision: 'approve' }, admin),
    ).rejects.toThrow('connection lost');
    expect(world.notifications.rows).toEqual([]);
    expect(reschedules.rows[0].status).toBe('Pending');
    expect(advances.rows[0]).toMatchObject({
      installmentAmount: '5000',
      startPeriod: 'December 2026',
    });
    save.mockRestore();

    // the inbox item can't be written: the decision rolls back with it
    jest
      .spyOn(world.notifications, 'save')
      .mockRejectedValueOnce(new Error('disk full'));
    await expect(
      service.decideReschedule('A1', r.id, { decision: 'approve' }, admin),
    ).rejects.toThrow('disk full');
    expect(reschedules.rows[0].status).toBe('Pending');
    expect(advances.rows[0].installmentAmount).toBe('5000');
  });

  it('refuses a reschedule that would start in an already-processed month', async () => {
    await expect(
      service.requestReschedule(
        'A1',
        { installmentAmount: 5000, startMonth: '2026-12', note: 'x' },
        officer,
      ),
    ).rejects.toThrow(/already processed/);
  });

  it('an early cash repayment reduces the balance and shortens the schedule', async () => {
    expect((await scheduleNow()).clearedPeriod).toBe('March 2027');
    await service.recordCashRepayment(
      'A1',
      { amount: 10000, paidOn: '2026-12-20', reference: 'RCPT-118' },
      officer,
    );
    const p = await scheduleNow();
    expect(p.clearedPeriod).toBe('January 2027');
    expect(recoveries.rows.find((r) => r.kind === 'cash')).toMatchObject({
      amount: '10000',
      reference: 'RCPT-118',
      status: 'recovered',
    });
  });

  it('can’t repay more than what’s left outside Pending payroll months', async () => {
    await expect(
      service.recordCashRepayment(
        'A1',
        { amount: 16000, paidOn: '2026-12-20', reference: 'R' },
        officer,
      ),
    ).rejects.toThrow(/At most Rs. 15,000/);
  });

  describe('at the same moment, and a failed audit write', () => {
    const ask = () =>
      service.requestReschedule(
        'A1',
        { installmentAmount: 2500, startMonth: '2027-02', note: 'Hardship' },
        officer,
      );

    it('reschedule approve and reject at the same moment: one wins, the other gets 409, one inbox item', async () => {
      const r = await ask();
      audit.mockClear();
      const { won, refused } = await atTheSameMoment(
        () =>
          service.decideReschedule('A1', r.id, { decision: 'approve' }, admin),
        () =>
          service.decideReschedule(
            'A1',
            r.id,
            { decision: 'reject', reason: 'Too long' },
            {
              name: 'M. Jayasuriya',
              role: 'Administrator',
              sub: 3,
              factoryId: 1,
            },
          ),
      );
      expect(won).toHaveLength(1);
      expect(refused).toEqual([expect.objectContaining({ status: 409 })]);
      expect(world.notifications.rows).toHaveLength(1);
      expect(audit).toHaveBeenCalledTimes(1);
      // the plan matches the decision that won
      const approved = reschedules.rows[0].status === 'Approved';
      expect(advances.rows[0].installmentAmount).toBe(
        approved ? '2500' : '5000',
      );
    });

    it('a failed audit write cancels the reschedule decision: still Pending, old plan, no inbox item', async () => {
      const r = await ask();
      audit.mockRejectedValueOnce(new Error('audit table unavailable'));
      await expect(
        service.decideReschedule('A1', r.id, { decision: 'approve' }, admin),
      ).rejects.toThrow('audit table unavailable');
      expect(reschedules.rows[0].status).toBe('Pending');
      expect(advances.rows[0]).toMatchObject({
        installmentAmount: '5000',
        startPeriod: 'December 2026',
      });
      expect(world.notifications.rows).toEqual([]);
    });

    it('two cash repayments at the same moment can’t together repay more than is owed', async () => {
      // Rs. 15,000 is left; each alone fits, both together don't
      const { won, refused } = await atTheSameMoment(
        () =>
          service.recordCashRepayment(
            'A1',
            { amount: 10000, paidOn: '2026-12-20', reference: 'R1' },
            officer,
          ),
        () =>
          service.recordCashRepayment(
            'A1',
            { amount: 10000, paidOn: '2026-12-20', reference: 'R2' },
            admin,
          ),
      );
      expect(won).toHaveLength(1);
      expect(refused).toHaveLength(1);
      expect(refused[0]).toBeInstanceOf(BadRequestException);
      expect((refused[0] as Error).message).toMatch(/At most Rs\. 5,000/);
      expect(recoveries.rows.filter((x) => x.kind === 'cash')).toHaveLength(1);
    });

    it('a failed audit write cancels a cash repayment: no recovery row, the advance unchanged', async () => {
      audit.mockRejectedValueOnce(new Error('audit table unavailable'));
      await expect(
        service.recordCashRepayment(
          'A1',
          { amount: 15000, paidOn: '2026-12-20', reference: 'R1' },
          officer,
        ),
      ).rejects.toThrow('audit table unavailable');
      expect(recoveries.rows.filter((x) => x.kind === 'cash')).toEqual([]);
      expect(advances.rows[0].deducted).toBe(false);
    });
  });

  describe('separated by factory (F4)', () => {
    it("another factory's advance is 404 for a reschedule request, and nothing is written", async () => {
      await expect(
        service.requestReschedule(
          'A1',
          { installmentAmount: 2500, startMonth: '2027-02', note: 'Hardship' },
          officerB,
        ),
      ).rejects.toThrow(new NotFoundException('No advance request "A1".'));
      expect(reschedules.rows).toEqual([]);
      expect(audit).not.toHaveBeenCalled();
    });

    it("another factory's Approver gets 404 deciding a reschedule: still Pending, the plan unchanged", async () => {
      const r = await service.requestReschedule(
        'A1',
        { installmentAmount: 2500, startMonth: '2027-02', note: 'Hardship' },
        officer,
      );
      audit.mockClear();
      for (const decision of ['approve', 'reject'] as const) {
        await expect(
          service.decideReschedule(
            'A1',
            r.id,
            { decision, reason: 'not ours' },
            adminB,
          ),
        ).rejects.toThrow(new NotFoundException('No advance request "A1".'));
      }
      expect(reschedules.rows[0].status).toBe('Pending');
      expect(advances.rows[0].installmentAmount).toBe('5000');
      expect(audit).not.toHaveBeenCalled();
      expect(world.notifications.rows).toEqual([]);
    });

    it("another factory's cash repayment is 404: no recovery row, the balance unchanged", async () => {
      const before = recoveries.rows.length;
      await expect(
        service.recordCashRepayment(
          'A1',
          { amount: 1000, paidOn: '2026-12-20', reference: 'RCPT-9' },
          officerB,
        ),
      ).rejects.toThrow(new NotFoundException('No advance request "A1".'));
      expect(recoveries.rows).toHaveLength(before);
      expect(audit).not.toHaveBeenCalled();
    });

    it('the factory check is the locked read inside the transaction (one SELECT … FOR UPDATE)', async () => {
      const findOne = jest.spyOn(advances, 'findOne');
      await service.recordCashRepayment(
        'A1',
        { amount: 1000, paidOn: '2026-12-20', reference: 'RCPT-10' },
        officer,
      );
      expect(findOne).toHaveBeenCalledWith({
        where: { id: 'A1', factoryId: 1 },
        lock: { mode: 'pessimistic_write' },
      });
    });

    it('a login with no factory is refused (403) before anything is read', async () => {
      const noFactory: Actor = { ...officer, factoryId: undefined };
      await expect(
        service.recordCashRepayment(
          'A1',
          { amount: 1000, paidOn: '2026-12-20', reference: 'RCPT-11' },
          noFactory,
        ),
      ).rejects.toThrow(ForbiddenException);
    });
  });
});
