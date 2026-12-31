import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { Repository } from 'typeorm';
import type { PermissionLevel } from '../admin/admin-map';
import type { AuditService } from '../audit/audit.service';
import { inboxWorld } from '../inbox/testing/inbox-fakes';
import type { DispatchAccessService } from '../dispatch/dispatch-access.service';
import type { PayAdjustmentDto } from './dto/pay-adjustment.dto';
import type { EmployeeAttendanceEntity } from './employee-attendance.entity';
import type { EmployeeEntity } from './employee.entity';
import type { Actor } from './employees.service';
import { PayAdjustmentEntity } from './pay-adjustment.entity';
import { PayAdjustmentService } from './pay-adjustment.service';
import type { PayRateEntity } from './pay-rate.entity';
import type { PayRatesService } from './pay-rates.service';
import { toPayVersion } from './pay-resolution';
import type { PayrollRunEntity } from './payroll-run.entity';
import {
  DEFAULT_PAYROLL_SETTINGS,
  type PayrollSettingsService,
} from './payroll-settings.service';

/** Pay adjustments — prepare, approve, reject (Administration-Addendum §8). */

const NOW = new Date('2026-11-15T04:00:00Z');
const LEVELS: Record<string, PermissionLevel> = {
  Administrator: 'approve',
  Manager: 'edit',
  Officer: 'none',
};
const ORDER: PermissionLevel[] = ['none', 'view', 'edit', 'approve'];
const access = {
  levelFor: (who: { role: string }) =>
    Promise.resolve(LEVELS[who.role] ?? 'none'),
  require: (who: { role: string }, needed: PermissionLevel, what: string) =>
    ORDER.indexOf(LEVELS[who.role] ?? 'none') < ORDER.indexOf(needed)
      ? Promise.reject(new ForbiddenException(`Your role may not ${what}.`))
      : Promise.resolve(),
};

const manager: Actor = {
  name: 'R. Jayasuriya',
  role: 'Manager',
  sub: 3,
  nic: '198011112222',
  factoryId: 1,
};
const admin: Actor = {
  name: 'A. Bandara',
  role: 'Administrator',
  sub: 1,
  nic: '197512345678',
  factoryId: 1,
};
/** the same roles, in another factory (which has no employees in these tests) */
const managerB: Actor = { ...manager, sub: 23, nic: null, factoryId: 2 };
const adminB: Actor = { ...admin, sub: 21, nic: null, factoryId: 2 };

const employee = (o: Partial<EmployeeEntity>): EmployeeEntity =>
  ({
    id: 2,
    name: 'N. Silva',
    nic: '199523456789',
    role: 'Machine Operator',
    category: 'factory',
    status: 'Active',
    factoryId: 1,
    ...o,
  }) as EmployeeEntity;

/** `where` as the table reads it: every field given must match. */
const matches = (row: object, where?: object) =>
  !where ||
  Object.entries(where).every(
    ([k, v]) => (row as Record<string, unknown>)[k] === v,
  );

function build() {
  const adjustments: PayAdjustmentEntity[] = [];
  const rates: PayRateEntity[] = [
    {
      id: 1,
      scope: 'role',
      role: 'Machine Operator',
      employeeId: null,
      effectiveDate: '2019-01-01',
      dayRate: '400',
      dayOtRate: '600',
      nightRate: '480',
      nightOtRate: '720',
      reason: 'r',
      setBy: 's',
      source: 'migration',
      adjustmentId: null,
    } as PayRateEntity,
    {
      id: 2,
      scope: 'employee',
      role: null,
      employeeId: 6,
      effectiveDate: '2019-01-01',
      dayRate: '450',
      dayOtRate: '675',
      nightRate: '540',
      nightOtRate: '810',
      reason: 'r',
      setBy: 's',
      source: 'migration',
      adjustmentId: null,
    } as PayRateEntity,
  ];
  const people = [
    employee({}),
    employee({ id: 6, name: 'D. Wijesinghe', nic: '197512345678' }), // the Administrator's NIC
    employee({ id: 4, name: 'P. Kumara', nic: '199011112222', role: 'Driver' }),
  ];
  const runs: Partial<PayrollRunEntity>[] = [];
  // Every audit entry goes through `write`. `record` is best-effort like AuditService.record (a
  // failure is swallowed); a pay-change decision uses `recordOrThrow`, whose failure cancels it.
  const write = jest.fn().mockResolvedValue(undefined);
  const audit = {
    write,
    record: (...args: unknown[]) =>
      (write(...args) as Promise<void>).catch(() => undefined),
    recordOrThrow: write,
  };
  const refreshCache = jest.fn().mockResolvedValue(undefined);
  let seq = 0;
  /** Set to make the save that marks a change approved fail, as a lost connection would. */
  const faults = { approvedSave: false };
  // Like a database: rows are stored and read back as copies, so a change made to an object
  // in memory is not "saved" until save() succeeds.
  const clone = <T>(x: T): T => structuredClone(x);
  const adjustmentRepo = {
    create: (p: Partial<PayAdjustmentEntity>) => ({ ...p }),
    save: (a: PayAdjustmentEntity) => {
      if (faults.approvedSave && a.status === 'approved') {
        return Promise.reject(new Error('connection lost'));
      }
      a.id ??= ++seq;
      const i = adjustments.findIndex((x) => x.id === a.id);
      if (i >= 0) adjustments[i] = clone(a);
      else adjustments.push(clone(a));
      return Promise.resolve(a);
    },
    findOne: ({ where }: { where: { id: number; factoryId?: number } }) => {
      const a = adjustments.find((x) => matches(x, where));
      return Promise.resolve(a ? clone(a) : null);
    },
    find: (o?: { where?: object }) =>
      Promise.resolve(
        adjustments.filter((x) => matches(x, o?.where)).map(clone),
      ),
  };
  const rateRepo = {
    create: (p: Partial<PayRateEntity>) => ({ ...p }),
    save: (rows: PayRateEntity[]) => {
      rows.forEach((r) => rates.push({ ...r, id: rates.length + 1 }));
      return Promise.resolve(rows);
    },
  };
  // the Manager (who prepares) and both Administrators, in factory 1
  const world = inboxWorld({
    people: [
      { id: 3, role: 'factory_manager', factoryId: 1 },
      { id: 1, role: 'factory_admin', factoryId: 1 },
      { id: 9, role: 'factory_admin', factoryId: 1 },
    ],
  });
  // A transaction: rolls pay_adjustments, pay_rates and the inbox (notifications) back if the
  // callback throws, and runs one at a time
  // (what the row lock on pay_adjustments does for two decisions on the same change).
  const repos: Record<string, unknown> = {
    PayAdjustmentEntity: adjustmentRepo,
    PayRateEntity: rateRepo,
  };
  for (const [entity, repo] of world.entries) {
    repos[(entity as { name: string }).name] = repo;
  }
  const em = { getRepository: (e: { name: string }) => repos[e.name] };
  let queue: Promise<unknown> = Promise.resolve();
  const transaction = <T>(cb: (m: typeof em) => Promise<T>): Promise<T> => {
    const run = async () => {
      const before = {
        adjustments: adjustments.map(clone),
        rates: rates.map(clone),
        notifications: world.notifications.rows.map(clone),
      };
      try {
        return await cb(em);
      } catch (err) {
        adjustments.splice(0, adjustments.length, ...before.adjustments);
        rates.splice(0, rates.length, ...before.rates);
        world.notifications.rows.splice(
          0,
          world.notifications.rows.length,
          ...before.notifications,
        );
        throw err;
      }
    };
    const p = queue.then(run, run);
    queue = p.catch(() => undefined);
    return p;
  };
  const service = new PayAdjustmentService(
    {
      ...adjustmentRepo,
      manager: { transaction },
    } as unknown as Repository<PayAdjustmentEntity>,
    {
      find: (o?: { where?: object }) =>
        Promise.resolve(people.filter((p) => matches(p, o?.where))),
    } as unknown as Repository<EmployeeEntity>,
    {
      find: () =>
        Promise.resolve([
          {
            employeeId: 2,
            date: '2026-10-05',
            dayHours: '160',
            dayOtHours: '10',
            nightHours: '0',
            nightOtHours: '0',
          },
        ]),
    } as unknown as Repository<EmployeeAttendanceEntity>,
    {
      // a run with no factory written is factory 1's (the tests' only factory with people)
      find: (o?: { where?: object }) =>
        Promise.resolve(
          runs.filter((r) => matches({ factoryId: 1, ...r }, o?.where)),
        ),
    } as unknown as Repository<PayrollRunEntity>,
    {
      versions: () => Promise.resolve(rates.map((r) => toPayVersion(r))),
      refreshCache,
    } as unknown as PayRatesService,
    {
      get: () => Promise.resolve({ ...DEFAULT_PAYROLL_SETTINGS }),
    } as unknown as PayrollSettingsService,
    access as unknown as DispatchAccessService,
    audit as unknown as AuditService,
  );
  return { service, rates, runs, audit, refreshCache, faults, world };
}

const raise: PayAdjustmentDto = {
  scope: 'role',
  role: 'Machine Operator',
  direction: 'increase',
  kind: 'percent',
  amount: 5,
  rounding: 0,
  effectiveDate: '2026-12-01',
  reason: 'Annual increment',
};

describe('PayAdjustmentService', () => {
  it('the Manager prepares; nothing changes in pay history until it is approved', async () => {
    const h = build();
    const adj = await h.service.prepare(raise, manager, NOW);
    expect(adj).toMatchObject({ status: 'pending', changeLabel: '+5%' });
    expect(adj.lines.map((l) => [l.name, l.onOverride, l.new.dayRate])).toEqual(
      [
        ['D. Wijesinghe', true, 472.5],
        ['N. Silva', false, 420],
      ],
    );
    // 160 day hours × Rs 20 + 10 OT hours × Rs 30, for N. Silva last month
    expect(adj.totalMonthlyChange).toBe(3500);
    expect(h.rates).toHaveLength(2);
    expect(h.audit.write).toHaveBeenCalledWith(
      manager,
      expect.objectContaining({ action: 'Prepared pay change' }),
    );
  });

  it('nobody approves their own change, or one that includes them', async () => {
    const h = build();
    const adj = await h.service.prepare(raise, manager, NOW);
    await expect(
      h.service.decide(
        adj.id,
        'approve',
        undefined,
        { ...manager, role: 'Administrator' },
        NOW,
      ),
    ).rejects.toThrow(/You prepared this pay change/);
    // the Administrator's NIC belongs to D. Wijesinghe, who is in the change
    await expect(
      h.service.decide(adj.id, 'approve', undefined, admin, NOW),
    ).rejects.toThrow(/includes you \(D\. Wijesinghe\)/);
    expect((await h.service.list(admin))[0].approval).toEqual({
      canDecide: false,
      blockedReason:
        'This pay change includes you (D. Wijesinghe) — someone else must approve it.',
    });
  });

  it('approval writes the role rate once and an override for each person on their own rate; audited', async () => {
    const h = build();
    const adj = await h.service.prepare(raise, manager, NOW);
    const other: Actor = { ...admin, nic: null, sub: 9, name: 'S. Admin' };
    const done = await h.service.decide(
      adj.id,
      'approve',
      undefined,
      other,
      NOW,
    );
    expect(done.status).toBe('approved');
    const added = h.rates.slice(2);
    expect(
      added.map((r) => [
        r.scope,
        r.role ?? r.employeeId,
        r.dayRate,
        r.effectiveDate,
        r.source,
        r.adjustmentId,
      ]),
    ).toEqual([
      ['employee', 6, '472.5', '2026-12-01', 'adjustment', adj.id],
      ['role', 'Machine Operator', '420', '2026-12-01', 'adjustment', adj.id],
    ]);
    expect(h.refreshCache).toHaveBeenCalledWith([6, 2], NOW);
    // written inside the decision's transaction
    expect(h.audit.write).toHaveBeenLastCalledWith(
      other,
      expect.objectContaining({ action: 'Approved pay change' }),
      expect.objectContaining({
        getRepository: expect.any(Function) as unknown,
      }),
    );
  });

  it('a decrease needs the written-agreement confirmation; a processed month blocks it, even at approval', async () => {
    const h = build();
    const cut = {
      ...raise,
      scope: 'employees' as const,
      employeeIds: ['EMP-0002'],
      direction: 'decrease' as const,
      kind: 'amount' as const,
      amount: 10,
    };
    await expect(h.service.prepare(cut, manager, NOW)).rejects.toThrow(
      /written agreement/,
    );
    const adj = await h.service.prepare(
      { ...cut, decreaseAgreement: true },
      manager,
      NOW,
    );
    // December payroll gets processed while it waits
    h.runs.push({
      employeeId: 2,
      period: 'December 2026',
      status: 'Processed',
    });
    await expect(
      h.service.decide(
        adj.id,
        'approve',
        undefined,
        { ...admin, nic: null, sub: 9 },
        NOW,
      ),
    ).rejects.toThrow(ConflictException);
    expect(h.rates).toHaveLength(2);
  });

  it('a rejection needs a reason; only payRates: approve decides', async () => {
    const h = build();
    const adj = await h.service.prepare(raise, manager, NOW);
    await expect(
      h.service.decide(adj.id, 'reject', undefined, manager, NOW),
    ).rejects.toThrow(ForbiddenException);
    const other: Actor = { ...admin, nic: null, sub: 9 };
    await expect(
      h.service.decide(adj.id, 'reject', ' ', other, NOW),
    ).rejects.toThrow(BadRequestException);
    const r = await h.service.decide(
      adj.id,
      'reject',
      'Budget not approved',
      other,
      NOW,
    );
    expect(r).toMatchObject({
      status: 'rejected',
      decisionReason: 'Budget not approved',
    });
    expect(h.rates).toHaveLength(2);
    // the Manager who prepared it is told why
    expect(h.world.notifications.rows).toEqual([
      expect.objectContaining({
        userId: 3,
        factoryId: 1,
        type: 'pay_change_decided',
        title: `Pay change #${adj.id} rejected`,
        body: 'Rejected by A. Bandara: Budget not approved',
        referenceType: 'pay_change',
        referenceKey: String(adj.id),
      }),
    ]);
  });

  it('an approval that fails after pay history is written leaves no pay history behind', async () => {
    const h = build();
    const adj = await h.service.prepare(raise, manager, NOW);
    const other: Actor = { ...admin, nic: null, sub: 9, name: 'S. Admin' };
    h.faults.approvedSave = true;
    await expect(
      h.service.decide(adj.id, 'approve', undefined, other, NOW),
    ).rejects.toThrow('connection lost');
    // the change is still pending, so no pay history may point at it
    expect((await h.service.list(admin))[0].status).toBe('pending');
    expect(h.rates.filter((r) => r.adjustmentId === adj.id)).toEqual([]);
    expect(h.audit.write).not.toHaveBeenCalledWith(
      other,
      expect.objectContaining({ action: 'Approved pay change' }),
    );
  });

  it('an approval whose inbox write fails leaves no decision, no pay history and no inbox item', async () => {
    const h = build();
    const adj = await h.service.prepare(raise, manager, NOW);
    const other: Actor = { ...admin, nic: null, sub: 9, name: 'S. Admin' };
    // The inbox item is written in saveDecision, after pay history and the status (a failed
    // audit entry has its own test below).
    jest
      .spyOn(h.world.notifications, 'save')
      .mockRejectedValueOnce(new Error('connection lost'));
    await expect(
      h.service.decide(adj.id, 'approve', undefined, other, NOW),
    ).rejects.toThrow('connection lost');
    expect((await h.service.list(admin))[0].status).toBe('pending');
    expect(h.rates.filter((r) => r.adjustmentId === adj.id)).toEqual([]);
    expect(h.world.notifications.rows).toEqual([]);
    const calls = h.audit.write.mock.calls as Array<
      [unknown, { action: string }]
    >;
    const actions = calls.map((c) => c[1].action);
    expect(actions).not.toContain('Approved pay change');
  });

  it('an approval whose audit write fails is cancelled: still pending, no pay history, no inbox item', async () => {
    const h = build();
    const adj = await h.service.prepare(raise, manager, NOW);
    const other: Actor = { ...admin, nic: null, sub: 9, name: 'S. Admin' };
    h.audit.write.mockRejectedValueOnce(new Error('audit table unavailable'));
    await expect(
      h.service.decide(adj.id, 'approve', undefined, other, NOW),
    ).rejects.toThrow('audit table unavailable');
    expect((await h.service.list(admin))[0].status).toBe('pending');
    expect(h.rates.filter((r) => r.adjustmentId === adj.id)).toEqual([]);
    expect(h.world.notifications.rows).toEqual([]);
    expect(h.refreshCache).not.toHaveBeenCalled();
  });

  it('a rejection whose audit write fails is cancelled: still pending, no inbox item', async () => {
    const h = build();
    const adj = await h.service.prepare(raise, manager, NOW);
    const other: Actor = { ...admin, nic: null, sub: 9, name: 'S. Admin' };
    h.audit.write.mockRejectedValueOnce(new Error('audit table unavailable'));
    await expect(
      h.service.decide(adj.id, 'reject', 'Budget not approved', other, NOW),
    ).rejects.toThrow('audit table unavailable');
    expect((await h.service.list(admin))[0].status).toBe('pending');
    expect(h.world.notifications.rows).toEqual([]);
  });

  it('two approvals at the same time: one wins, the other is told it is already approved', async () => {
    const h = build();
    const adj = await h.service.prepare(raise, manager, NOW);
    const first: Actor = { ...admin, nic: null, sub: 9, name: 'S. Admin' };
    const second: Actor = { ...admin, nic: null, sub: 10, name: 'K. Perera' };
    const results = await Promise.allSettled([
      h.service.decide(adj.id, 'approve', undefined, first, NOW),
      h.service.decide(adj.id, 'approve', undefined, second, NOW),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    const lost = results.find((r) => r.status === 'rejected');
    expect((lost as PromiseRejectedResult).reason).toBeInstanceOf(
      ConflictException,
    );
    expect(h.rates.filter((r) => r.adjustmentId === adj.id)).toHaveLength(2);
    expect(
      h.audit.write.mock.calls.filter(
        ([, input]) =>
          (input as { action: string }).action === 'Approved pay change',
      ),
    ).toHaveLength(1);
  });

  it('an approval and a rejection at the same time: only one of them happens', async () => {
    const h = build();
    const adj = await h.service.prepare(raise, manager, NOW);
    const a: Actor = { ...admin, nic: null, sub: 9, name: 'S. Admin' };
    const b: Actor = { ...admin, nic: null, sub: 10, name: 'K. Perera' };
    const results = await Promise.allSettled([
      h.service.decide(adj.id, 'approve', undefined, a, NOW),
      h.service.decide(adj.id, 'reject', 'Budget not approved', b, NOW),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const status = (await h.service.list(admin))[0].status;
    expect(h.rates.filter((r) => r.adjustmentId === adj.id)).toHaveLength(
      status === 'approved' ? 2 : 0,
    );
  });
});

describe('PayAdjustmentService — separated by factory (F4)', () => {
  it("lists only the caller's factory's pay changes", async () => {
    const h = build();
    await h.service.prepare(raise, manager, NOW);
    expect(await h.service.list(admin)).toHaveLength(1);
    expect(await h.service.list(adminB)).toEqual([]);
  });

  it("another factory's Administrator gets 404 deciding a change: still pending, no pay history, no inbox item", async () => {
    const h = build();
    const adj = await h.service.prepare(raise, manager, NOW);
    h.audit.write.mockClear();
    for (const decision of ['approve', 'reject'] as const) {
      await expect(
        h.service.decide(adj.id, decision, 'not ours', adminB, NOW),
      ).rejects.toThrow(
        new NotFoundException(`Pay change #${adj.id} not found.`),
      );
    }
    expect((await h.service.list(admin))[0].status).toBe('pending');
    expect(h.rates).toHaveLength(2);
    expect(h.world.notifications.rows).toEqual([]);
    expect(h.audit.write).not.toHaveBeenCalled();
    expect(h.refreshCache).not.toHaveBeenCalled();
  });

  it("another factory's employees are never in a change: their ids are left out like unknown ones", async () => {
    const h = build();
    const p = await h.service.preview(
      {
        ...raise,
        scope: 'employees',
        role: undefined,
        employeeIds: ['EMP-0002', 'EMP-0006'],
      },
      managerB,
      NOW,
    );
    expect(p.lines).toEqual([]);
    const all = await h.service.preview(
      { ...raise, scope: 'all' },
      managerB,
      NOW,
    );
    expect(all.lines).toEqual([]);
  });
});
