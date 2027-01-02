import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { AGENT_JOB_ROLE } from './employee-roles';
import { inboxWorld } from '../inbox/testing/inbox-fakes';
import { attachSerialTx, atTheSameMoment } from '../testing/tx-fakes';
import { EmployeeEntity as EmployeeEntityClass } from './employee.entity';
import type { Repository } from 'typeorm';
import type { EmployeeAttendanceEntity } from './employee-attendance.entity';
import type { EmployeeEntity } from './employee.entity';
import { type Actor, EmployeesService } from './employees.service';
import type { PayRatesService } from './pay-rates.service';
import type { CreateEmployeeDto } from './dto/create-employee.dto';
import { PayrollRunEntity } from './payroll-run.entity';
import { SalaryAdvanceEntity } from './salary-advance.entity';
import { AdvanceRecoveryEntity } from './advance-recovery.entity';
import {
  DEFAULT_PAYROLL_SETTINGS,
  type PayrollSettingsService,
} from './payroll-settings.service';

/** Minimal in-memory stand-in for the TypeORM Repository surface the service uses. */
class FakeRepository<T extends { id: string | number }> {
  private readonly store = new Map<string | number, T>();
  private seq = 1000;

  seed(record: T): void {
    this.store.set(record.id, record);
  }

  /** Plain equality `where` only (what the limit facts use); no where → everything. */
  find(opts?: { where?: Partial<T> }): Promise<T[]> {
    const where = opts?.where;
    return Promise.resolve(
      [...this.store.values()].filter(
        (r) =>
          !where ||
          Array.isArray(where) ||
          (Object.entries(where) as [keyof T, unknown][]).every(
            ([k, v]) => typeof v === 'object' || r[k] === v,
          ),
      ),
    );
  }

  /** Every field of `where` must match (the factory check included). */
  findOne({ where }: { where: Partial<T> }): Promise<T | null> {
    const entries = Object.entries(where) as [keyof T, unknown][];
    return Promise.resolve(
      [...this.store.values()].find((r) =>
        entries.every(([k, v]) => r[k] === v),
      ) ?? null,
    );
  }

  create(partial: Partial<T>): T {
    return partial as T;
  }

  save(record: T): Promise<T> {
    // a serial id, like the DB, for rows created without one (advance_recoveries)
    if (record.id === undefined) (record as { id: number }).id = ++this.seq;
    this.store.set(record.id, record);
    return Promise.resolve(record);
  }

  remove(record: T): Promise<T> {
    this.store.delete(record.id);
    return Promise.resolve(record);
  }

  delete({ id }: { id: string | number }): Promise<void> {
    this.store.delete(id);
    return Promise.resolve();
  }

  get size(): number {
    return this.store.size;
  }
}

function makeEmployee(overrides: Partial<EmployeeEntity> = {}): EmployeeEntity {
  return {
    id: 1,
    factoryId: 1,
    userId: null,
    name: 'N. Silva',
    nic: '199523456789',
    dob: '1995-08-03',
    contact: '0719876543',
    address: 'No. 5, Lake View, Nuwara Eliya',
    role: 'Machine Operator',
    department: 'Factory Floor',
    hireDate: '2023-11-01',
    employmentType: 'Permanent',
    status: 'Active',
    bankName: "People's Bank",
    bankBranch: 'Kandy',
    bankAccount: '1002458800',
    paymentMethod: 'bank',
    deactivatedOn: null,
    category: 'factory',
    dayRate: '500.00',
    dayOtRate: '750.00',
    nightRate: '600.00',
    nightOtRate: '900.00',
    hasLogin: false,
    lastUpdatedBy: null,
    lastUpdatedOn: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

function makeAttendance(
  overrides: Partial<EmployeeAttendanceEntity> = {},
): EmployeeAttendanceEntity {
  return {
    id: 1,
    employeeId: 1,
    date: '2026-07-01',
    status: 'Present',
    dayHours: '8.00',
    dayOtHours: '0.00',
    nightHours: '0.00',
    nightOtHours: '0.00',
    markedBy: 'S. Fernando',
    half: null,
    shortOut: null,
    shortBack: null,
    holidayWorked: false,
    leaveRequestId: null,
    markedAt: null,
    editReason: null,
    source: 'portal',
    createdAt: new Date('2026-07-01T00:00:00.000Z'),
    ...overrides,
  };
}

function makeAdvance(
  overrides: Partial<SalaryAdvanceEntity> = {},
): SalaryAdvanceEntity {
  return {
    id: 'EMP-ADV-0001',
    factoryId: 1,
    employeeId: 1,
    employeeName: 'N. Silva',
    amount: '8000.00',
    reason: 'Family event',
    dateRequested: '2026-07-05',
    status: 'Pending',
    deducted: false,
    decidedBy: null,
    decidedOn: null,
    decisionReason: null,
    payrollPeriod: null,
    recoveredPeriod: null,
    installmentAmount: null,
    installmentMonths: null,
    startPeriod: null,
    requestedByUserId: null,
    requestedByName: null,
    planChangeNote: null,
    createdAt: new Date('2026-07-05T00:00:00.000Z'),
    ...overrides,
  };
}

function makePayroll(
  overrides: Partial<PayrollRunEntity> = {},
): PayrollRunEntity {
  return {
    id: 'PR-0001',
    factoryId: 1,
    employeeId: 1,
    employeeName: 'N. Silva',
    period: 'July 2026',
    dayHours: '160.00',
    dayOtHours: '0.00',
    nightHours: '0.00',
    nightOtHours: '0.00',
    dayRate: '500.00',
    dayOtRate: '750.00',
    nightRate: '600.00',
    nightOtRate: '900.00',
    gross: '80000.00',
    deductionsAdvances: '0.00',
    deductionsOther: '0.00',
    status: 'Pending',
    missingBank: false,
    processedBy: null,
    processedOn: null,
    payoutMethod: null,
    excludedReason: null,
    excludedBy: null,
    excludedOn: null,
    isFinal: false,
    createdAt: new Date('2026-07-01T00:00:00.000Z'),
    ...overrides,
  };
}

const validEmployeeDto: CreateEmployeeDto = {
  name: 'N. Silva',
  nic: '199523456789',
  dob: '1995-08-03',
  contact: '0719876543',
  address: 'No. 5, Lake View, Nuwara Eliya',
  role: 'Machine Operator',
  department: 'Factory Floor',
  hireDate: '2023-11-01',
  employmentType: 'Permanent',
  bank: "People's Bank",
  branch: 'Kandy',
  account: '1002458800',
  hasLogin: false,
};

describe('EmployeesService', () => {
  let employeeRepo: FakeRepository<EmployeeEntity>;
  let attendanceRepo: FakeRepository<EmployeeAttendanceEntity>;
  let advanceRepo: FakeRepository<SalaryAdvanceEntity>;
  let payrollRepo: FakeRepository<PayrollRunEntity>;
  let recoveryRepo: FakeRepository<AdvanceRecoveryEntity>;
  let service: EmployeesService;
  let world: ReturnType<typeof inboxWorld>;
  let auditRecord: jest.Mock;
  let recordRegistration: jest.Mock;
  let provisioning: {
    assertContactFree: jest.Mock;
    provision: jest.Mock;
    deprovision: jest.Mock;
    syncContact: jest.Mock;
  };

  const admin: Actor = {
    name: 'A. Bandara',
    role: 'Administrator',
    factoryId: 1,
  };
  const officer: Actor = { name: 'S. Fernando', role: 'Officer', factoryId: 1 };

  beforeEach(() => {
    employeeRepo = new FakeRepository();
    attendanceRepo = new FakeRepository();
    advanceRepo = new FakeRepository();
    payrollRepo = new FakeRepository();
    recoveryRepo = new FakeRepository();
    // portal staff: three in factory 1, one in factory 2; payroll is edit for Officers and up
    world = inboxWorld({
      people: [
        { id: 21, role: 'factory_admin', factoryId: 1 },
        { id: 22, role: 'factory_officer', factoryId: 1 },
        { id: 23, role: 'factory_manager', factoryId: 1 },
        { id: 31, role: 'factory_officer', factoryId: 2 },
      ],
      grants: [
        { role: 'Administrator', module: 'payroll', level: 'approve' },
        { role: 'Officer', module: 'payroll', level: 'edit' },
        { role: 'Manager', module: 'payroll', level: 'view' },
      ],
    });
    attachSerialTx([
      [EmployeeEntityClass, employeeRepo],
      [SalaryAdvanceEntity, advanceRepo],
      [PayrollRunEntity, payrollRepo],
      [AdvanceRecoveryEntity, recoveryRepo],
      ...world.entries,
    ]);
    provisioning = {
      assertContactFree: jest.fn().mockResolvedValue(undefined),
      provision: jest
        .fn()
        .mockResolvedValue({ initialPassword: 'Temp-pass-1' }),
      deprovision: jest.fn().mockResolvedValue([]),
      syncContact: jest.fn().mockResolvedValue(undefined),
    };

    auditRecord = jest.fn().mockResolvedValue(undefined);
    recordRegistration = jest.fn().mockResolvedValue(undefined);
    service = new EmployeesService(
      employeeRepo as unknown as Repository<EmployeeEntity>,
      attendanceRepo as unknown as Repository<EmployeeAttendanceEntity>,
      advanceRepo as unknown as Repository<SalaryAdvanceEntity>,
      payrollRepo as unknown as Repository<PayrollRunEntity>,
      {
        record: auditRecord,
        // money decisions write their audit row fail-closed, inside the transaction
        recordOrThrow: auditRecord,
      } as unknown as import('../audit/audit.service').AuditService,
      provisioning as unknown as import('../dispatch/agent-provisioning.service').AgentProvisioningService,
      recoveryRepo as unknown as Repository<AdvanceRecoveryEntity>,
      {
        get: () => Promise.resolve({ ...DEFAULT_PAYROLL_SETTINGS }),
      } as unknown as PayrollSettingsService,
      // pay history: each employee's own rates as an override from 2000 — the same pay these
      // tests always used; pay-resolution.spec covers role rates and dates. One role rate too, so
      // the factory's role pay rates are set (payroll refuses without them); every employee here
      // has an override, so it prices nobody. Only factory 1 has role rates: factory 2 never set
      // its own (F8a), and no rate of factory 1's is ever used for it.
      {
        versions: async (factoryId: number) => [
          ...(factoryId === 1
            ? [
                {
                  id: 9000,
                  scope: 'role',
                  role: 'Unused Role',
                  employeeId: null,
                  effectiveDate: '2000-01-01',
                  dayRate: 1,
                  dayOtRate: 1,
                  nightRate: 1,
                  nightOtRate: 1,
                  reason: 'test',
                  setBy: 'test',
                  source: 'migration',
                  adjustmentId: null,
                },
              ]
            : []),
          ...(await employeeRepo.find({ where: { factoryId } })).map((e) => ({
            id: e.id,
            scope: 'employee',
            role: null,
            employeeId: e.id,
            effectiveDate: '2000-01-01',
            dayRate: Number(e.dayRate),
            dayOtRate: Number(e.dayOtRate),
            nightRate: Number(e.nightRate),
            nightOtRate: Number(e.nightOtRate),
            reason: 'test',
            setBy: 'test',
            source: 'migration',
            adjustmentId: null,
          })),
        ],
        recordRegistration: recordRegistration,
      } as unknown as PayRatesService,
    );
  });

  /** 10 day hours @ Rs. 500 in July = Rs. 5,000 gross for employee 1 */
  const seedJulyAttendance = (hours = 10) =>
    attendanceRepo.seed(
      makeAttendance({ id: 99, date: '2026-07-10', dayHours: String(hours) }),
    );
  const recovery = (
    over: Partial<AdvanceRecoveryEntity>,
  ): AdvanceRecoveryEntity =>
    ({
      id: Math.floor(Math.random() * 1e6),
      kind: 'payroll',
      period: 'July 2026',
      payrollRunId: null,
      status: 'reserved',
      plannedAmount: '0',
      amount: '0',
      reference: null,
      paidOn: null,
      recordedBy: null,
      createdAt: new Date(),
      ...over,
    }) as AdvanceRecoveryEntity;

  describe('Tea Collecting Agent role → dispatch', () => {
    const agentDto: CreateEmployeeDto = {
      ...validEmployeeDto,
      name: 'P. Fernando',
      nic: '199312345706',
      contact: '0777000016',
      role: AGENT_JOB_ROLE,
    };

    it('registering an agent provisions their mobile login and returns the one-time password', async () => {
      const result = await service.create(agentDto, admin);
      expect(provisioning.assertContactFree).toHaveBeenCalledWith('0777000016');
      expect(provisioning.provision).toHaveBeenCalledTimes(1);
      // the agent joins the acting user's factory (Multi-Factory step 2)
      expect(provisioning.provision).toHaveBeenCalledWith(expect.anything(), 1);
      expect(result.role).toBe(AGENT_JOB_ROLE);
      expect(result.initialPassword).toBe('Temp-pass-1');
    });

    it('does not provision (or return a password) for any other role', async () => {
      const result = await service.create(validEmployeeDto, admin);
      expect(provisioning.provision).not.toHaveBeenCalled();
      expect(result.initialPassword).toBeUndefined();
    });

    it('refuses a contact number that already has a login — and saves nothing', async () => {
      provisioning.assertContactFree.mockRejectedValue(
        new ConflictException('already has a login'),
      );
      await expect(service.create(agentDto, admin)).rejects.toThrow(
        ConflictException,
      );
      expect(employeeRepo.size).toBe(0);
    });

    it("an actor with no factory can't register an agent — and nothing is saved", async () => {
      await expect(
        service.create(agentDto, { ...admin, factoryId: undefined }),
      ).rejects.toThrow(/isn't linked to a factory/);
      expect(provisioning.provision).not.toHaveBeenCalled();
      expect(employeeRepo.size).toBe(0);
    });

    it('rolls the registration back if provisioning fails part-way', async () => {
      provisioning.provision.mockRejectedValue(new Error('db down'));
      await expect(service.create(agentDto, admin)).rejects.toThrow('db down');
      expect(employeeRepo.size).toBe(0);
    });

    it('deactivating an agent removes them from dispatch (frees routes, suspends login)', async () => {
      employeeRepo.seed(makeEmployee({ role: AGENT_JOB_ROLE }));
      provisioning.deprovision.mockResolvedValue([5]);
      await service.deactivate('EMP-0001', admin);
      expect(provisioning.deprovision).toHaveBeenCalledTimes(1);
    });

    it('deactivating a non-agent never touches dispatch', async () => {
      employeeRepo.seed(makeEmployee({ role: 'Driver' }));
      await service.deactivate('EMP-0001', admin);
      expect(provisioning.deprovision).not.toHaveBeenCalled();
    });

    it('changing an existing employee INTO the agent role provisions them', async () => {
      employeeRepo.seed(makeEmployee({ role: 'Driver' }));
      const result = await service.update(
        'EMP-0001',
        { ...validEmployeeDto, role: AGENT_JOB_ROLE },
        admin,
      );
      expect(provisioning.provision).toHaveBeenCalledTimes(1);
      expect(result.initialPassword).toBe('Temp-pass-1');
    });

    it('changing an agent AWAY from the role deprovisions them', async () => {
      employeeRepo.seed(makeEmployee({ role: AGENT_JOB_ROLE }));
      await service.update(
        'EMP-0001',
        { ...validEmployeeDto, role: 'Driver' },
        admin,
      );
      expect(provisioning.deprovision).toHaveBeenCalledTimes(1);
      expect(provisioning.provision).not.toHaveBeenCalled();
    });

    it('editing an agent who stays an agent keeps their login in step with the contact number', async () => {
      employeeRepo.seed(makeEmployee({ role: AGENT_JOB_ROLE }));
      await service.update(
        'EMP-0001',
        { ...validEmployeeDto, role: AGENT_JOB_ROLE },
        admin,
      );
      expect(provisioning.syncContact).toHaveBeenCalledTimes(1);
      expect(provisioning.provision).not.toHaveBeenCalled();
    });
  });

  describe('roster — Administrator only', () => {
    it('allows Administrator to create', async () => {
      const result = await service.create(validEmployeeDto, admin);
      expect(result.name).toBe('N. Silva');
      expect(result.status).toBe('Active');
      expect(result.hasLogin).toBe(false);
    });

    it('allows Administrator to deactivate', async () => {
      employeeRepo.seed(makeEmployee());
      const result = await service.deactivate('EMP-0001', admin);
      expect(result.status).toBe('Inactive');
    });

    it('registering an employee starts their pay history (Administration-Addendum §6)', async () => {
      await service.create(
        {
          ...validEmployeeDto,
          dayRate: 450,
          dayOtRate: 675,
          nightRate: 540,
          nightOtRate: 810,
        },
        admin,
      );
      expect(recordRegistration).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'N. Silva' }),
        { dayRate: 450, dayOtRate: 675, nightRate: 540, nightOtRate: 810 },
        'A. Bandara',
      );
    });

    it('pay can’t be overwritten on the edit form — only through a dated, approved pay change', async () => {
      employeeRepo.seed(makeEmployee());
      await expect(
        service.update(
          'EMP-0001',
          { ...validEmployeeDto, dayRate: 999 },
          admin,
        ),
      ).rejects.toThrow(/Change pay/);
      // the same rates (or none) save as before
      await expect(
        service.update(
          'EMP-0001',
          { ...validEmployeeDto, dayRate: 500 },
          admin,
        ),
      ).resolves.toMatchObject({ name: 'N. Silva' });
    });

    it('rejects a hire date in the future', async () => {
      await expect(
        service.create({ ...validEmployeeDto, hireDate: '2099-01-01' }, admin),
      ).rejects.toThrow(ConflictException);
    });

    it('rejects an employee under 18', async () => {
      await expect(
        service.create({ ...validEmployeeDto, dob: '2020-01-01' }, admin),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('advances — request + decide', () => {
    it('allows Officer to decide (approve)', async () => {
      employeeRepo.seed(makeEmployee());
      advanceRepo.seed(makeAdvance());
      const result = await service.decideAdvance(
        'EMP-ADV-0001',
        { decision: 'approve' },
        officer,
      );
      expect(result.status).toBe('Approved');
      expect(result.decidedBy).toBe(officer.name);
    });

    it('the decision reaches the person who asked, in their inbox', async () => {
      advanceRepo.seed(makeAdvance({ requestedByUserId: 22 }));
      await service.decideAdvance(
        'EMP-ADV-0001',
        { decision: 'reject', reason: 'Over the limit' },
        { ...admin, sub: 21 },
      );
      expect(world.notifications.rows).toEqual([
        expect.objectContaining({
          userId: 22,
          factoryId: 1,
          type: 'advance_decided',
          title: 'Salary advance rejected — N. Silva',
          body: 'Rejected by A. Bandara: Over the limit',
          referenceType: 'salary_advance',
          referenceKey: 'EMP-ADV-0001',
        }),
      ]);
    });

    it('allows Administrator to decide (reject) — the reason is stored and audited', async () => {
      advanceRepo.seed(makeAdvance());
      const result = await service.decideAdvance(
        'EMP-ADV-0001',
        { decision: 'reject', reason: ' Exceeds policy ' },
        admin,
      );
      expect(result).toMatchObject({
        status: 'Rejected',
        decisionReason: 'Exceeds policy',
      });
      expect(auditRecord).toHaveBeenCalledWith(
        admin,
        expect.objectContaining({
          action: 'Rejected advance Rs. 8000',
          record: 'EMP-ADV-0001',
          details: 'N. Silva — Exceeds policy',
        }),
        expect.anything(), // the decision's transaction (fail-closed)
      );
    });

    it('a rejection without a reason is refused and nothing changes', async () => {
      advanceRepo.seed(makeAdvance());
      await expect(
        service.decideAdvance(
          'EMP-ADV-0001',
          { decision: 'reject', reason: '   ' },
          admin,
        ),
      ).rejects.toThrow(BadRequestException);
      expect((await advanceRepo.find())[0].status).toBe('Pending');
    });

    it('rejects deciding an already-decided advance', async () => {
      advanceRepo.seed(makeAdvance({ status: 'Approved' }));
      await expect(
        service.decideAdvance('EMP-ADV-0001', { decision: 'approve' }, officer),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('advance decisions at the same moment, and a failed audit write', () => {
    it('approve and reject at the same moment: one wins, the other gets 409, one inbox item, one audit row', async () => {
      employeeRepo.seed(makeEmployee());
      advanceRepo.seed(makeAdvance({ requestedByUserId: 22 }));
      const { won, refused } = await atTheSameMoment(
        () =>
          service.decideAdvance(
            'EMP-ADV-0001',
            { decision: 'approve' },
            { ...officer, sub: 23 },
          ),
        () =>
          service.decideAdvance(
            'EMP-ADV-0001',
            { decision: 'reject', reason: 'Over the limit' },
            { ...admin, sub: 21 },
          ),
      );
      expect(won).toHaveLength(1);
      expect(refused).toEqual([expect.any(ConflictException)]);
      const [row] = await advanceRepo.find();
      expect(row.status).toBe(won[0].status);
      expect(world.notifications.rows).toHaveLength(1);
      expect(auditRecord).toHaveBeenCalledTimes(1);
    });

    it('two approvals at the same moment: only one is recorded', async () => {
      employeeRepo.seed(makeEmployee());
      advanceRepo.seed(makeAdvance());
      const { won, refused } = await atTheSameMoment(
        () =>
          service.decideAdvance(
            'EMP-ADV-0001',
            { decision: 'approve' },
            officer,
          ),
        () =>
          service.decideAdvance('EMP-ADV-0001', { decision: 'approve' }, admin),
      );
      expect(won).toHaveLength(1);
      expect(refused).toEqual([expect.any(ConflictException)]);
      expect(auditRecord).toHaveBeenCalledTimes(1);
    });

    it('a failed audit write cancels the decision: still Pending, no inbox item, the caller gets the error', async () => {
      employeeRepo.seed(makeEmployee());
      advanceRepo.seed(makeAdvance({ requestedByUserId: 22 }));
      auditRecord.mockRejectedValueOnce(new Error('audit table unavailable'));
      await expect(
        service.decideAdvance('EMP-ADV-0001', { decision: 'approve' }, admin),
      ).rejects.toThrow('audit table unavailable');
      const [row] = await advanceRepo.find();
      expect(row).toMatchObject({ status: 'Pending', decidedBy: null });
      expect(world.notifications.rows).toHaveLength(0);
    });
  });

  describe('generatePayroll — aggregates attendance × rates', () => {
    it('refuses a period not written like "November 2026" with 400 and writes nothing', async () => {
      employeeRepo.seed(makeEmployee());
      for (const period of ['2026-11', 'Nov 2026', 'november 2026', '']) {
        await expect(
          service.generatePayroll({ period }, officer),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
      expect(await payrollRepo.find()).toEqual([]);
    });

    it('computes gross from day/OT/night hours × the employee current rates', async () => {
      employeeRepo.seed(
        makeEmployee({
          dayRate: '500.00',
          dayOtRate: '750.00',
          nightRate: '600.00',
          nightOtRate: '900.00',
        }),
      );
      attendanceRepo.seed(
        makeAttendance({
          id: 1,
          date: '2026-07-01',
          dayHours: '8.00',
          dayOtHours: '2.00',
        }),
      );
      attendanceRepo.seed(
        makeAttendance({
          id: 2,
          date: '2026-07-02',
          dayHours: '0.00',
          nightHours: '8.00',
          nightOtHours: '1.00',
        }),
      );

      const [row] = await service.generatePayroll(
        { period: 'July 2026' },
        officer,
      );

      // 8*500 + 2*750 + 8*600 + 1*900 = 4000 + 1500 + 4800 + 900 = 11200
      expect(row.gross).toBe(11200);
      expect(row.shiftHours).toEqual({
        day: 8,
        dayOt: 2,
        night: 8,
        nightOt: 1,
      });
    });

    it('produces zero gross, not an error, for an employee with no attendance', async () => {
      employeeRepo.seed(makeEmployee());
      const [row] = await service.generatePayroll(
        { period: 'July 2026' },
        officer,
      );
      expect(row.gross).toBe(0);
    });

    it('sums only Approved advances with a balance left into deductions.advances', async () => {
      employeeRepo.seed(makeEmployee());
      seedJulyAttendance(20); // Rs. 10,000 gross → up to Rs. 5,000 (50%) for advances
      advanceRepo.seed(
        makeAdvance({ id: 'A1', status: 'Approved', amount: '5000.00' }),
      );
      advanceRepo.seed(
        makeAdvance({ id: 'A2', status: 'Pending', amount: '3000.00' }),
      );
      advanceRepo.seed(
        makeAdvance({ id: 'A3', status: 'Approved', amount: '9000.00' }),
      );
      // A3 is already recovered in full
      recoveryRepo.seed(
        recovery({
          advanceId: 'A3',
          period: 'June 2026',
          status: 'recovered',
          plannedAmount: '9000',
          amount: '9000',
        }),
      );

      const [row] = await service.generatePayroll(
        { period: 'July 2026' },
        officer,
      );
      expect(row.deductions.advances).toBe(5000);
    });

    it('NET IS NEVER BELOW Rs. 0 — with Rs. 0 gross nothing is deducted and it all carries forward', async () => {
      employeeRepo.seed(makeEmployee());
      advanceRepo.seed(
        makeAdvance({ id: 'A1', status: 'Approved', amount: '15000.00' }),
      );

      const [row] = await service.generatePayroll(
        { period: 'August 2026' },
        officer,
      );
      expect(row.gross).toBe(0);
      expect(row.deductions.advances).toBe(0);
      expect(row.advanceLines).toEqual([
        expect.objectContaining({
          advanceId: 'A1',
          planned: 15000,
          deducted: 0,
          carried: 15000,
          remainingAfter: 15000,
        }),
      ]);
    });

    it('applies the cap (50% of gross) and carries the rest into the next month', async () => {
      employeeRepo.seed(makeEmployee());
      seedJulyAttendance(20); // Rs. 10,000
      attendanceRepo.seed(
        makeAttendance({ id: 98, date: '2026-08-10', dayHours: '20' }),
      );
      advanceRepo.seed(
        makeAdvance({ id: 'A1', status: 'Approved', amount: '20000.00' }),
      );

      const [july] = await service.generatePayroll(
        { period: 'July 2026' },
        officer,
      );
      expect(july.deductions.advances).toBe(5000);
      expect(july.gross - july.deductions.advances).toBe(5000);
      expect(july.advanceLines?.[0]).toMatchObject({
        deducted: 5000,
        carried: 15000,
        remainingAfter: 15000,
      });

      // August plans against what July hasn't reserved — never the same money twice
      const [august] = await service.generatePayroll(
        { period: 'August 2026' },
        officer,
      );
      expect(august.deductions.advances).toBe(5000);
      // recalculating July keeps its own reservation
      const [julyAgain] = await service.generatePayroll(
        { period: 'July 2026' },
        officer,
      );
      expect(julyAgain.deductions.advances).toBe(5000);
      expect(await recoveryRepo.find()).toHaveLength(2);
    });

    it('flags missingBank when any bank field is empty', async () => {
      employeeRepo.seed(makeEmployee({ bankAccount: '' }));
      const [row] = await service.generatePayroll(
        { period: 'July 2026' },
        officer,
      );
      expect(row.missingBank).toBe(true);
    });

    it('skips non-Active employees', async () => {
      employeeRepo.seed(makeEmployee({ status: 'Suspended' }));
      const rows = await service.generatePayroll(
        { period: 'July 2026' },
        officer,
      );
      expect(rows).toHaveLength(0);
    });
  });

  describe('processPayroll — missing-bank exclusion, advance deduction flip', () => {
    const noBank = { bankName: null, bankBranch: null, bankAccount: null };

    it('refuses a period not written like "November 2026" with 400 and processes nothing', async () => {
      employeeRepo.seed(makeEmployee());
      payrollRepo.seed(makePayroll({ id: 'PR-A', employeeId: 1 }));
      for (const period of ['2026-07', 'Jul 2026', ' July 2026', '']) {
        await expect(
          service.processPayroll({ period }, officer),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
      const rows = await payrollRepo.find();
      expect(rows.map((r) => r.status)).toEqual(['Pending']);
    });

    it('BLOCKS the run, naming them, when a bank-paid employee has no bank details', async () => {
      employeeRepo.seed(makeEmployee());
      employeeRepo.seed(
        makeEmployee({ id: 2, name: 'T. Rajapaksa', ...noBank }),
      );
      payrollRepo.seed(makePayroll({ id: 'PR-A', employeeId: 1 }));
      payrollRepo.seed(
        makePayroll({
          id: 'PR-B',
          employeeId: 2,
          employeeName: 'T. Rajapaksa',
        }),
      );

      await expect(service.processPayroll({}, officer)).rejects.toThrow(
        /T\. Rajapaksa/,
      );
      const rows = await payrollRepo.find();
      expect(rows.every((r) => r.status === 'Pending')).toBe(true);
    });

    it('excluded with a reason: the rest are processed, theirs stays Pending with the reason, audited', async () => {
      employeeRepo.seed(makeEmployee());
      employeeRepo.seed(
        makeEmployee({ id: 2, name: 'T. Rajapaksa', ...noBank }),
      );
      payrollRepo.seed(makePayroll({ id: 'PR-A', employeeId: 1 }));
      payrollRepo.seed(
        makePayroll({
          id: 'PR-B',
          employeeId: 2,
          employeeName: 'T. Rajapaksa',
        }),
      );

      const result = await service.processPayroll(
        {
          period: 'July 2026',
          exclusions: [{ employeeId: 'EMP-0002', reason: 'Bank form pending' }],
        },
        officer,
      );

      expect(result.map((r) => r.id)).toEqual(['PR-A']);
      const excluded = (await payrollRepo.find()).find((r) => r.id === 'PR-B');
      expect(excluded).toMatchObject({
        status: 'Pending',
        excludedReason: 'Bank form pending',
        excludedBy: officer.name,
      });
      expect(auditRecord).toHaveBeenCalledWith(
        officer,
        expect.objectContaining({
          action: 'Excluded 1 employee(s) from payroll run',
          details: 'T. Rajapaksa: Bank form pending',
        }),
        expect.anything(), // the run's transaction (fail-closed)
      );
    });

    it('a processed run reaches payroll: edit holders in the same factory, not the one who ran it', async () => {
      employeeRepo.seed(makeEmployee());
      payrollRepo.seed(makePayroll({ id: 'PR-A', employeeId: 1 }));
      await service.processPayroll(
        { period: 'July 2026' },
        { ...officer, sub: 22 },
      );
      expect(
        world.notifications.rows.map((n) => [n.userId, n.factoryId, n.type]),
      ).toEqual([[21, 1, 'payroll_processed']]);
      expect(world.notifications.rows[0]).toMatchObject({
        title: 'Payroll processed — July 2026',
        body: '1 employee(s) processed by S. Fernando.',
        referenceType: 'payroll_period',
        referenceKey: 'July 2026',
      });
    });

    it('checks bank details LIVE: cash-paid, or fixed since Generate, is processed', async () => {
      employeeRepo.seed(makeEmployee({ ...noBank, paymentMethod: 'cash' }));
      employeeRepo.seed(makeEmployee({ id: 2 }));
      payrollRepo.seed(makePayroll({ id: 'PR-A', employeeId: 1 }));
      // the generate-time snapshot said missing; the details were added afterwards
      payrollRepo.seed(
        makePayroll({ id: 'PR-B', employeeId: 2, missingBank: true }),
      );

      const result = await service.processPayroll({}, officer);
      expect(result.map((r) => r.id).sort()).toEqual(['PR-A', 'PR-B']);
    });

    it('records how each row is going to be paid; a later change never touches it', async () => {
      employeeRepo.seed(makeEmployee({ ...noBank, paymentMethod: 'cash' }));
      employeeRepo.seed(makeEmployee({ id: 2 }));
      const old = makePayroll({ id: 'PR-OLD', status: 'Processed' });
      payrollRepo.seed(old);
      payrollRepo.seed(makePayroll({ id: 'PR-A', employeeId: 1 }));
      payrollRepo.seed(makePayroll({ id: 'PR-B', employeeId: 2 }));
      await service.processPayroll({}, officer);
      const methods = async () =>
        Object.fromEntries(
          (await payrollRepo.find()).map((r) => [r.id, r.payoutMethod]),
        );
      const recorded = {
        'PR-A': 'cash',
        'PR-B': 'bank',
        'PR-OLD': null, // processed before this was recorded: not guessed
      };
      expect(await methods()).toEqual(recorded);
      await employeeRepo.save(makeEmployee({ paymentMethod: 'bank' }));
      expect(await methods()).toEqual(recorded);
    });

    it('recovers what the row reserved; the advance is marked recovered only once its balance is 0', async () => {
      payrollRepo.seed(makePayroll({ id: 'PR-A', employeeId: 1 }));
      advanceRepo.seed(
        makeAdvance({ id: 'FULL', status: 'Approved', amount: '8000' }),
      );
      advanceRepo.seed(
        makeAdvance({ id: 'PART', status: 'Approved', amount: '8000' }),
      );
      recoveryRepo.seed(
        recovery({
          id: 1,
          advanceId: 'FULL',
          plannedAmount: '8000',
          amount: '8000',
        }),
      );
      recoveryRepo.seed(
        recovery({
          id: 2,
          advanceId: 'PART',
          plannedAmount: '8000',
          amount: '3000',
        }),
      );

      await service.processPayroll({}, officer);

      const recs = await recoveryRepo.find();
      expect(recs.every((r) => r.status === 'recovered')).toBe(true);
      const advances = await advanceRepo.find();
      expect(advances.find((a) => a.id === 'FULL')?.deducted).toBe(true);
      // Rs. 5,000 is carried forward — still open
      expect(advances.find((a) => a.id === 'PART')?.deducted).toBe(false);
    });

    it('an advance approved after Generate is NOT recovered — it was never deducted', async () => {
      payrollRepo.seed(makePayroll({ id: 'PR-A', employeeId: 1 }));
      advanceRepo.seed(
        makeAdvance({ id: 'LATE', employeeId: 1, status: 'Approved' }),
      );

      await service.processPayroll({}, officer);

      expect(await recoveryRepo.find()).toHaveLength(0);
      const late = (await advanceRepo.find()).find((a) => a.id === 'LATE');
      expect(late?.deducted).toBe(false);
    });

    it('refuses to process a row whose net is below Rs. 0 (generated before the floor existed)', async () => {
      payrollRepo.seed(
        makePayroll({ id: 'PR-A', gross: '0', deductionsAdvances: '15000' }),
      );
      await expect(
        service.processPayroll({ period: 'July 2026' }, officer),
      ).rejects.toThrow(/below Rs\. 0.*recalculate/);
      expect((await payrollRepo.find())[0].status).toBe('Pending');
    });

    it('rejects when there is nothing eligible to process', async () => {
      payrollRepo.seed(makePayroll({ status: 'Processed' }));
      payrollRepo.seed(makePayroll({ id: 'PR-B', status: 'Processed' }));
      await expect(service.processPayroll({}, officer)).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('payroll runs at the same moment, and a failed audit write', () => {
    const reserved = () =>
      recovery({
        id: 1,
        advanceId: 'EMP-ADV-0001',
        payrollRunId: 'PR-A',
        plannedAmount: '8000',
        amount: '8000',
      });
    const processedAudits = () =>
      (auditRecord.mock.calls as Array<[unknown, { action: string }]>).filter(
        ([, input]) => input.action === 'Processed payroll run',
      );

    it('two Process runs at the same moment: one processes, the other gets 409; the advance is recovered once', async () => {
      employeeRepo.seed(makeEmployee());
      advanceRepo.seed(makeAdvance({ status: 'Approved' }));
      payrollRepo.seed(
        makePayroll({ id: 'PR-A', deductionsAdvances: '8000.00' }),
      );
      recoveryRepo.seed(reserved());
      const { won, refused } = await atTheSameMoment(
        () => service.processPayroll({ period: 'July 2026' }, officer),
        () => service.processPayroll({ period: 'July 2026' }, admin),
      );
      expect(won).toHaveLength(1);
      expect(refused).toEqual([
        new ConflictException('No pending payroll rows are ready to process.'),
      ]);
      expect(
        world.notifications.rows.filter((n) => n.type === 'payroll_processed'),
      ).toHaveLength(2); // once: one item for each of the two payroll: edit holders
      expect(processedAudits()).toHaveLength(1);
      expect(await recoveryRepo.find()).toEqual([
        expect.objectContaining({ status: 'recovered', payrollRunId: 'PR-A' }),
      ]);
    });

    it('Generate during Process for the same month: one after the other, so the processed row keeps the figures it was paid on', async () => {
      employeeRepo.seed(makeEmployee());
      seedJulyAttendance(); // Rs. 5,000 when regenerated; the Pending row says Rs. 80,000
      payrollRepo.seed(makePayroll({ id: 'PR-A' }));
      const { won, refused } = await atTheSameMoment<unknown>(
        () => service.processPayroll({ period: 'July 2026' }, officer),
        () => service.generatePayroll({ period: 'July 2026' }, officer),
      );
      expect(refused).toEqual([]);
      const paid = (won[0] as { gross: number }[])[0];
      const [row] = await payrollRepo.find();
      expect(row.status).toBe('Processed');
      expect(Number(row.gross)).toBe(paid.gross);
    });

    it('a failed audit write cancels a Process run: rows still Pending, the advance still reserved, nobody told', async () => {
      employeeRepo.seed(makeEmployee());
      advanceRepo.seed(makeAdvance({ status: 'Approved' }));
      payrollRepo.seed(
        makePayroll({ id: 'PR-A', deductionsAdvances: '8000.00' }),
      );
      recoveryRepo.seed(reserved());
      auditRecord.mockRejectedValueOnce(new Error('audit table unavailable'));
      await expect(
        service.processPayroll({ period: 'July 2026' }, officer),
      ).rejects.toThrow('audit table unavailable');
      expect((await payrollRepo.find())[0].status).toBe('Pending');
      expect((await recoveryRepo.find())[0].status).toBe('reserved');
      expect(world.notifications.rows).toEqual([]);
    });

    it('a failed audit write cancels Generate: no payroll rows, no reservations', async () => {
      employeeRepo.seed(makeEmployee());
      seedJulyAttendance();
      advanceRepo.seed(makeAdvance({ status: 'Approved' }));
      auditRecord.mockRejectedValueOnce(new Error('audit table unavailable'));
      await expect(
        service.generatePayroll({ period: 'July 2026' }, officer),
      ).rejects.toThrow('audit table unavailable');
      expect(await payrollRepo.find()).toEqual([]);
      expect(await recoveryRepo.find()).toEqual([]);
    });
  });

  describe('installments — plan, approval changes, no self-approval (§10)', () => {
    // the start months below are fixed dates, and a repayment may not start in a month that has
    // passed (#288 PR B): pin "today" to 20 Nov 2026 (only Date; timers stay real)
    beforeEach(() => {
      jest.useFakeTimers({
        now: new Date('2026-11-20T04:00:00Z'),
        doNotFake: [
          'nextTick',
          'setImmediate',
          'clearImmediate',
          'setInterval',
          'clearInterval',
          'setTimeout',
          'clearTimeout',
          'queueMicrotask',
          'hrtime',
          'performance',
        ],
      });
    });
    afterEach(() => jest.useRealTimers());

    it('refuses a repayment that starts in a month that has passed; this month is fine (#288 #8)', async () => {
      employeeRepo.seed(makeEmployee());
      const req = (startMonth: string) =>
        service.requestAdvance(
          {
            employeeId: 'EMP-0001',
            amount: 6000,
            reason: 'x',
            repayment: 'installments',
            installmentAmount: 3000,
            startMonth,
          },
          officer,
        );
      await expect(req('2026-10')).rejects.toThrow(
        'The repayment can’t start in a month that has already passed.',
      );
      expect(await advanceRepo.find()).toEqual([]);
      const ok = await req('2026-11');
      expect(ok.plan.startPeriod).toBe('November 2026');
    });

    const asUser = (
      a: Actor,
      sub: number,
      nic: string | null = null,
    ): Actor => ({
      ...a,
      sub,
      nic,
    });

    it('stores the plan: an amount per month fills in the months, from the given start month', async () => {
      employeeRepo.seed(makeEmployee());
      const a = await service.requestAdvance(
        {
          employeeId: 'EMP-0001',
          amount: 20000,
          reason: 'School fees',
          repayment: 'installments',
          installmentAmount: 6000,
          startMonth: '2026-12',
        },
        asUser(officer, 2),
      );
      expect(a.plan).toEqual({
        installment: 6000,
        months: 4,
        startPeriod: 'December 2026',
      });
      expect(a.clearedPeriod).toBe('March 2027');
      expect(a.requestedBy).toBe(officer.name);
    });

    it('a number of months fills in the installment; one deduction is amount × 1', async () => {
      employeeRepo.seed(makeEmployee());
      const byMonths = await service.requestAdvance(
        {
          employeeId: 'EMP-0001',
          amount: 20000,
          reason: 'x',
          repayment: 'installments',
          months: 6,
          startMonth: '2027-01',
        },
        officer,
      );
      expect(byMonths.plan).toMatchObject({ installment: 3334, months: 6 });
      // one open advance at a time: clear the first before the second request
      await advanceRepo.delete({ id: byMonths.id });
      const single = await service.requestAdvance(
        {
          employeeId: 'EMP-0001',
          amount: 8000,
          reason: 'x',
          startMonth: '2027-01',
        },
        officer,
      );
      expect(single.plan).toMatchObject({ installment: 8000, months: 1 });
    });

    it('refuses an installment above the advance or a plan longer than the maximum (6)', async () => {
      employeeRepo.seed(makeEmployee());
      const req = (installmentAmount: number) =>
        service.requestAdvance(
          {
            employeeId: 'EMP-0001',
            amount: 20000,
            reason: 'x',
            repayment: 'installments',
            installmentAmount,
          },
          officer,
        );
      await expect(req(25000)).rejects.toThrow(BadRequestException);
      await expect(req(3000)).rejects.toThrow(/most allowed is 6/);
    });

    it('SELF-APPROVAL IS BLOCKED ON THE SERVER — the requester can’t approve it', async () => {
      employeeRepo.seed(makeEmployee());
      advanceRepo.seed(makeAdvance({ requestedByUserId: 2 }));
      await expect(
        service.decideAdvance(
          'EMP-ADV-0001',
          { decision: 'approve' },
          asUser(officer, 2),
        ),
      ).rejects.toThrow(/You requested this advance/);
      expect((await advanceRepo.find())[0].status).toBe('Pending');
      // someone else can
      const ok = await service.decideAdvance(
        'EMP-ADV-0001',
        { decision: 'approve' },
        asUser(admin, 1),
      );
      expect(ok.status).toBe('Approved');
    });

    it('…nor the employee themself — NICs compared in the 12-digit form (old 853202937V = 198532002937)', async () => {
      employeeRepo.seed(makeEmployee({ nic: '853202937V' }));
      advanceRepo.seed(makeAdvance({ requestedByUserId: 7 }));
      await expect(
        service.decideAdvance(
          'EMP-ADV-0001',
          { decision: 'approve' },
          asUser(officer, 2, '198532002937'),
        ),
      ).rejects.toThrow(/This advance is for you/);
    });

    it('an approver may change the plan, but only with a note', async () => {
      employeeRepo.seed(makeEmployee());
      advanceRepo.seed(
        makeAdvance({
          amount: '20000',
          installmentAmount: '20000',
          installmentMonths: 1,
          startPeriod: 'December 2026',
        }),
      );
      await expect(
        service.decideAdvance(
          'EMP-ADV-0001',
          { decision: 'approve', installmentAmount: 5000 },
          admin,
        ),
      ).rejects.toThrow(/note is required/);
      const ok = await service.decideAdvance(
        'EMP-ADV-0001',
        {
          decision: 'approve',
          installmentAmount: 5000,
          note: 'Spread over 4 months',
        },
        admin,
      );
      expect(ok).toMatchObject({
        plan: { installment: 5000, months: 4, startPeriod: 'December 2026' },
        planChangeNote: 'Spread over 4 months',
      });
    });
  });

  describe('installments in payroll — one installment a month from the start month (§10)', () => {
    it('deducts nothing before the start month, then one installment a month', async () => {
      employeeRepo.seed(makeEmployee());
      seedJulyAttendance(100); // Rs. 50,000 gross — the cap isn't the limit here
      attendanceRepo.seed(
        makeAttendance({ id: 98, date: '2026-08-10', dayHours: '100' }),
      );
      advanceRepo.seed(
        makeAdvance({
          id: 'A1',
          status: 'Approved',
          amount: '20000',
          installmentAmount: '6000',
          installmentMonths: 4,
          startPeriod: 'August 2026',
        }),
      );
      const [july] = await service.generatePayroll(
        { period: 'July 2026' },
        officer,
      );
      const [august] = await service.generatePayroll(
        { period: 'August 2026' },
        officer,
      );
      expect(july.deductions.advances).toBe(0);
      expect(august.deductions.advances).toBe(6000);
    });

    it('a leaver’s final payroll owes the whole balance, up to the cap — the rest is reported', async () => {
      employeeRepo.seed(
        makeEmployee({ status: 'Inactive', deactivatedOn: '2026-07-20' }),
      );
      seedJulyAttendance(20); // Rs. 10,000 → cap Rs. 5,000
      advanceRepo.seed(
        makeAdvance({
          id: 'A1',
          status: 'Approved',
          amount: '20000',
          installmentAmount: '2000',
          installmentMonths: 10,
          startPeriod: 'September 2026',
        }),
      );
      const [row] = await service.generatePayroll(
        { period: 'July 2026' },
        officer,
      );
      expect(row.isFinal).toBe(true);
      expect(row.deductions.advances).toBe(5000);
      expect(row.advanceLines?.[0]).toMatchObject({
        planned: 20000,
        deducted: 5000,
        remainingAfter: 15000,
      });
      // no row for a month after they left
      expect(
        await service.generatePayroll({ period: 'August 2026' }, officer),
      ).toHaveLength(0);
    });
  });

  describe('references: two made in the same millisecond never get the same one', () => {
    // the old references came from the clock's last 4 digits + 1 random digit: frozen here,
    // two rows used to get the same one and the second overwrote the first
    let spies: jest.SpyInstance[] = [];
    beforeEach(() => {
      spies = [
        jest.spyOn(Date, 'now').mockReturnValue(1_767_312_000_123),
        jest.spyOn(Math, 'random').mockReturnValue(0.5),
      ];
    });
    afterEach(() => spies.forEach((s) => s.mockRestore()));

    it('two salary advances: different EMP-ADV references, both saved', async () => {
      employeeRepo.seed(makeEmployee());
      employeeRepo.seed(
        makeEmployee({ id: 2, name: 'T. Rajapaksa', nic: '199612345678' }),
      );
      const ask = (employeeId: string) =>
        service.requestAdvance(
          { employeeId, amount: 5000, reason: 'School fees' },
          officer,
        );
      const a = await ask('EMP-0001');
      const b = await ask('EMP-0002');
      expect(a.id).not.toBe(b.id);
      const ids = (await advanceRepo.find()).map((r) => r.id);
      expect(ids).toHaveLength(2);
      for (const id of ids) expect(id).toMatch(/^EMP-ADV-\d{5}$/);
    });

    it('a payroll run for three staff: three PR rows, three different references', async () => {
      employeeRepo.seed(makeEmployee());
      employeeRepo.seed(
        makeEmployee({ id: 2, name: 'T. Rajapaksa', nic: '199612345678' }),
      );
      employeeRepo.seed(
        makeEmployee({ id: 3, name: 'K. Perera', nic: '199712345678' }),
      );
      const rows = await service.generatePayroll(
        { period: 'July 2026' },
        officer,
      );
      expect(new Set(rows.map((r) => r.id)).size).toBe(3);
      const saved = await payrollRepo.find();
      expect(saved).toHaveLength(3);
      for (const r of saved) expect(r.id).toMatch(/^PR-\d{5}$/);
    });
  });

  describe('not found', () => {
    it('rejects an unknown employee id', async () => {
      await expect(service.findById('EMP-9999', 1)).rejects.toThrow();
    });

    it('rejects a malformed employee id', async () => {
      await expect(service.findById('nope', 1)).rejects.toThrow();
    });
  });

  describe('advance limits — checked at request and again at approval', () => {
    const body = (e: unknown) =>
      (e as ConflictException).getResponse() as {
        code: string;
        rule: string;
        limitRs: number | null;
        message: string;
      };
    const processed = (id: string, period: string, gross: string, o = {}) =>
      makePayroll({ id, period, gross, status: 'Processed', ...o });

    it('takes the latest processed month that paid something (Pending and excluded rows skipped)', async () => {
      employeeRepo.seed(makeEmployee());
      payrollRepo.seed(processed('PR-1', 'October 2026', '100000.00'));
      payrollRepo.seed(processed('PR-2', 'November 2026', '65000.00'));
      payrollRepo.seed(
        makePayroll({
          id: 'PR-3',
          period: 'December 2026',
          gross: '200000.00',
        }),
      );
      payrollRepo.seed(
        processed('PR-4', 'January 2027', '90000.00', {
          excludedReason: 'Left out',
        }),
      );
      payrollRepo.seed(processed('PR-5', 'February 2027', '0.00'));
      // another employee's run never counts
      payrollRepo.seed(
        processed('PR-6', 'March 2027', '20000.00', { employeeId: 2 }),
      );
      const v = await service.salaryLimitVerdict(1);
      expect(v.limitRs).toBe(32500);
      expect(v.limitText).toContain('Rs. 65,000 (November 2026)');
    });

    it('a request over the cap is refused with the numbers and nothing is saved; the limit itself is allowed', async () => {
      employeeRepo.seed(makeEmployee());
      payrollRepo.seed(processed('PR-1', 'November 2026', '60000.00'));
      const req = (amount: number) =>
        service.requestAdvance(
          { employeeId: 'EMP-0001', amount, reason: 'x' },
          officer,
        );
      const err: unknown = await req(30000.01).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect(body(err)).toMatchObject({
        code: 'ADVANCE_LIMIT',
        rule: 'cap',
        limitRs: 30000,
      });
      expect(body(err).message).toBe(
        'Over the limit: limit is Rs. 30,000, 50% of last processed gross Rs. 60,000 (November 2026).',
      );
      expect(advanceRepo.size).toBe(0);
      await expect(req(30000)).resolves.toMatchObject({ amount: 30000 });
      expect(auditRecord).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({
          details: expect.stringContaining('limit Rs. 30,000') as string,
        }),
        expect.anything(), // inside the request's transaction
      );
    });

    it('refuses an employee who isn’t Active, and a second open advance', async () => {
      employeeRepo.seed(makeEmployee({ status: 'Suspended' }));
      const err: unknown = await service
        .requestAdvance(
          { employeeId: 'EMP-0001', amount: 1000, reason: 'x' },
          officer,
        )
        .catch((e: unknown) => e);
      expect(body(err).rule).toBe('inactive');

      employeeRepo.seed(makeEmployee({ status: 'Active' }));
      advanceRepo.seed(
        makeAdvance({
          id: 'EMP-ADV-0230',
          status: 'Approved',
          amount: '12000.00',
        }),
      );
      const err2: unknown = await service
        .requestAdvance(
          { employeeId: 'EMP-0001', amount: 1000, reason: 'x' },
          officer,
        )
        .catch((e: unknown) => e);
      expect(body(err2).rule).toBe('one_open');
      expect(body(err2).message).toContain('EMP-ADV-0230, Rs. 12,000 left');
      expect(advanceRepo.size).toBe(1);
    });

    it('a fully recovered advance no longer blocks a new request', async () => {
      employeeRepo.seed(makeEmployee());
      advanceRepo.seed(
        makeAdvance({
          id: 'EMP-ADV-0230',
          status: 'Approved',
          amount: '8000.00',
        }),
      );
      recoveryRepo.seed({
        id: 1,
        advanceId: 'EMP-ADV-0230',
        kind: 'payroll',
        period: 'August 2026',
        payrollRunId: null,
        status: 'recovered',
        plannedAmount: '8000.00',
        amount: '8000.00',
        reference: null,
        paidOn: null,
        recordedBy: null,
        createdAt: new Date(),
      });
      await expect(
        service.requestAdvance(
          { employeeId: 'EMP-0001', amount: 5000, reason: 'x' },
          officer,
        ),
      ).resolves.toMatchObject({ status: 'Pending' });
    });

    it('approval re-checks with today’s numbers: over the cap stays Pending, Reject still works', async () => {
      employeeRepo.seed(makeEmployee());
      payrollRepo.seed(processed('PR-1', 'November 2026', '60000.00'));
      // a request made before the release, above today's cap
      advanceRepo.seed(makeAdvance({ amount: '40000.00' }));
      const err: unknown = await service
        .decideAdvance('EMP-ADV-0001', { decision: 'approve' }, admin)
        .catch((e: unknown) => e);
      expect(body(err)).toMatchObject({ rule: 'cap', limitRs: 30000 });
      expect((await advanceRepo.find())[0].status).toBe('Pending');
      const rejected = await service.decideAdvance(
        'EMP-ADV-0001',
        { decision: 'reject', reason: 'Over the new limit' },
        admin,
      );
      expect(rejected.status).toBe('Rejected');
    });

    it('approval doesn’t count the request itself, but a second pending request blocks it', async () => {
      employeeRepo.seed(makeEmployee());
      advanceRepo.seed(makeAdvance());
      advanceRepo.seed(
        makeAdvance({ id: 'EMP-ADV-0002', dateRequested: '2026-07-06' }),
      );
      const err: unknown = await service
        .decideAdvance('EMP-ADV-0001', { decision: 'approve' }, admin)
        .catch((e: unknown) => e);
      expect(body(err).rule).toBe('one_open');
      expect(body(err).message).toContain(
        'EMP-ADV-0002, waiting for a decision',
      );
      await service.decideAdvance(
        'EMP-ADV-0002',
        { decision: 'reject', reason: 'Duplicate' },
        admin,
      );
      const ok = await service.decideAdvance(
        'EMP-ADV-0001',
        { decision: 'approve' },
        admin,
      );
      expect(ok.status).toBe('Approved');
      expect(auditRecord).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({
          details: expect.stringContaining(
            'within the limit Rs. 50,000',
          ) as string,
        }),
        expect.anything(),
      );
    });

    it('an approved advance above today’s cap is never re-checked or changed', async () => {
      employeeRepo.seed(makeEmployee());
      payrollRepo.seed(processed('PR-1', 'November 2026', '20000.00'));
      advanceRepo.seed(makeAdvance({ status: 'Approved', amount: '45000.00' }));
      const v = await service.salaryLimitVerdict(1, {
        excludeAdvanceId: 'EMP-ADV-0001',
      });
      expect(v).toMatchObject({ ok: true, limitRs: 10000 });
      const [a] = await advanceRepo.find();
      expect([a.status, a.amount]).toEqual(['Approved', '45000.00']);
    });
  });

  describe('separated by factory (F4)', () => {
    const officerB: Actor = { ...officer, factoryId: 2 };

    it("another factory's employee is 404 for a new advance, and nothing is saved", async () => {
      employeeRepo.seed(makeEmployee());
      await expect(
        service.requestAdvance(
          {
            employeeId: 'EMP-0001',
            amount: 20000,
            reason: 'School fees',
            repayment: 'full',
          } as never,
          officerB,
        ),
      ).rejects.toThrow(new NotFoundException('No employee "EMP-0001".'));
      expect(await advanceRepo.find()).toEqual([]);
      expect(auditRecord).not.toHaveBeenCalled();
    });

    it("another factory's Approver gets 404 deciding an advance: still Pending, nothing audited", async () => {
      employeeRepo.seed(makeEmployee());
      advanceRepo.seed(makeAdvance());
      for (const decision of ['approve', 'reject'] as const) {
        await expect(
          service.decideAdvance(
            'EMP-ADV-0001',
            { decision, reason: 'not ours' },
            officerB,
          ),
        ).rejects.toThrow(
          new NotFoundException('No advance request "EMP-ADV-0001".'),
        );
      }
      expect((await advanceRepo.find())[0].status).toBe('Pending');
      expect(auditRecord).not.toHaveBeenCalled();
    });

    it("payroll is per factory: another factory's Generate and Process never touch these rows", async () => {
      employeeRepo.seed(makeEmployee());
      payrollRepo.seed(makePayroll({ id: 'PR-A', employeeId: 1 }));
      // factory 2 never set its role pay rates (F8a): refused, and factory 1's row is untouched
      await expect(
        service.generatePayroll({ period: 'July 2026' }, officerB),
      ).rejects.toThrow('Set the role pay rates first');
      await expect(
        service.processPayroll({ period: 'July 2026' }, officerB),
      ).rejects.toThrow(ConflictException);
      const [row] = await payrollRepo.find();
      expect(row).toMatchObject({ id: 'PR-A', status: 'Pending' });
      expect(await service.listPayroll(2)).toEqual([]);
      expect((await service.listPayroll(1)).map((r) => r.id)).toEqual(['PR-A']);
    });
  });

  describe('separated by factory (F5)', () => {
    const adminB: Actor = { ...admin, factoryId: 2 };

    it("lists only the caller's factory's employees; another factory's is 404 like a missing one", async () => {
      employeeRepo.seed(makeEmployee());
      employeeRepo.seed(
        makeEmployee({
          id: 2,
          factoryId: 2,
          name: 'B. Worker',
          nic: '199812345678',
          contact: '0718888888',
        }),
      );
      expect((await service.findAll(1)).map((e) => e.name)).toEqual([
        'N. Silva',
      ]);
      await expect(service.findById('EMP-0002', 1)).rejects.toThrow(
        NotFoundException,
      );
      const other = await service
        .findById('EMP-0002', 1)
        .catch((e: unknown) => (e as Error).message);
      const missing = (await service
        .findById('EMP-0404', 1)
        .catch((e: unknown) => (e as Error).message)) as string;
      expect(other).toBe(missing.replace('EMP-0404', 'EMP-0002'));
    });

    it("another factory's employee is 404 to change or deactivate; nothing changes", async () => {
      employeeRepo.seed(makeEmployee());
      const before = JSON.stringify(await employeeRepo.find());
      await expect(
        service.update('EMP-0001', { name: 'Changed' } as never, adminB),
      ).rejects.toThrow(NotFoundException);
      await expect(service.deactivate('EMP-0001', adminB)).rejects.toThrow(
        NotFoundException,
      );
      expect(JSON.stringify(await employeeRepo.find())).toBe(before);
      expect(auditRecord).not.toHaveBeenCalled();
      expect(provisioning.deprovision).not.toHaveBeenCalled();
    });

    it('a NIC registered at another factory gets a clear refusal, and no second HR record', async () => {
      employeeRepo.seed(makeEmployee());
      const err = await service
        .create(validEmployeeDto, adminB)
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect((err as Error).message).toMatch(
        /already registered at another factory/,
      );
      // at its own factory the usual duplicate message
      const same = await service
        .create(validEmployeeDto, admin)
        .catch((e: unknown) => (e as Error).message);
      expect(same).not.toMatch(/another factory/);
      expect(await employeeRepo.find()).toHaveLength(1);
    });

    it("attendance lists only the caller's factory's rows", async () => {
      employeeRepo.seed(makeEmployee());
      attendanceRepo.seed(makeAttendance({ factoryId: 1 }));
      expect(await service.listAttendance(2)).toEqual([]);
      expect(await service.listAttendance(1)).toHaveLength(1);
    });
  });

  describe('each factory its own role pay rates (F8a)', () => {
    it('a factory that never set its role pay rates is refused with the message; no payroll row is written', async () => {
      employeeRepo.seed(
        makeEmployee({
          id: 2,
          factoryId: 2,
          name: 'B. Worker',
          nic: '199812345678',
          contact: '0718888888',
        }),
      );
      attendanceRepo.seed(
        makeAttendance({
          id: 7,
          employeeId: 2,
          factoryId: 2,
          date: '2026-07-01',
        }),
      );
      await expect(
        service.generatePayroll(
          { period: 'July 2026' },
          { ...officer, factoryId: 2 },
        ),
      ).rejects.toThrow(
        new BadRequestException(
          'Set the role pay rates first (Employees → Pay rates).',
        ),
      );
      expect(await payrollRepo.find()).toEqual([]);
      expect(auditRecord).not.toHaveBeenCalled();
    });
  });
});
