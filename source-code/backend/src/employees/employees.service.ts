import {
  advanceLimitError,
  rs,
  salaryAdvanceLimit,
  type AdvanceLimitVerdict,
  type OpenAdvanceFact,
} from '../advances/advance-limits';
import { planText } from '../advances/installments';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  type EntityManager,
  type EntityTarget,
  type ObjectLiteral,
  Repository,
} from 'typeorm';
import { AuditService } from '../audit/audit.service';
import type { AppRole } from '../auth/role-map';
import { actorFactoryId } from '../auth/session-check';
import { AgentProvisioningService } from '../dispatch/agent-provisioning.service';
import { loadOwnedForUpdate } from '../common/factory-scope.helpers';
import { freeBusinessId } from '../common/business-id';
import { lockPeople } from '../common/money-locks';
import { toHolders, toRequester, inboxActor } from '../inbox/portal-inbox';
import { CreateEmployeeDto } from './dto/create-employee.dto';
import { GeneratePayrollDto } from './dto/generate-payroll.dto';
import { ProcessPayrollDto } from './dto/process-payroll.dto';
import { RequestAdvanceDto } from './dto/request-advance.dto';
import { UpdateEmployeeDto } from './dto/update-employee.dto';
import { EmployeeAttendanceEntity } from './employee-attendance.entity';
import {
  formatEmployeeId,
  parseEmployeeId,
  type PublicAdvance,
  type PublicAttendance,
  type PublicEmployee,
  type PublicPayrollRow,
} from './employee-map';
import { EmployeeEntity } from './employee.entity';
import { isAgentRole } from './employee-roles';
import {
  payslipAdvanceLines,
  planMonthDeductions,
  recoveryOf,
  remainingOf,
} from './advance-balance';
import { AdvanceRecoveryEntity } from './advance-recovery.entity';
import { PayrollSettingsService } from './payroll-settings.service';
import { hasNoBankDetails } from './payroll-view';
import {
  isPeriodLabel,
  keyToLabel,
  labelToKey,
  PERIOD_LABEL_MESSAGE,
} from '../reports/reports-map';
import { localDate } from '../dispatch/dispatch-map';
import {
  addMonths,
  installmentForMonths,
  monthsForInstallment,
  planError,
  projectSchedule,
  selfApprovalCheck,
} from './advance-schedule';
import { grossByDay, payOn } from './pay-resolution';
import { PayRatesService, type PublicEmployeePay } from './pay-rates.service';
import { sumHours } from './payroll-gross';
import { PayrollRunEntity } from './payroll-run.entity';
import { SalaryAdvanceEntity } from './salary-advance.entity';

export interface Actor {
  name: string;
  role: AppRole;
  /** users.id — the no-self-approval check (Salary-Advances-Addendum §10) */
  sub?: number;
  /** the portal user's NIC, when on file */
  nic?: string | null;
  /** the portal user's factory, from the session check (never from the token) */
  factoryId?: number;
}

@Injectable()
export class EmployeesService {
  constructor(
    @InjectRepository(EmployeeEntity)
    private readonly employeeRepo: Repository<EmployeeEntity>,
    @InjectRepository(EmployeeAttendanceEntity)
    private readonly attendanceRepo: Repository<EmployeeAttendanceEntity>,
    @InjectRepository(SalaryAdvanceEntity)
    private readonly advanceRepo: Repository<SalaryAdvanceEntity>,
    @InjectRepository(PayrollRunEntity)
    private readonly payrollRepo: Repository<PayrollRunEntity>,
    private readonly audit: AuditService,
    private readonly agentProvisioning: AgentProvisioningService,
    @InjectRepository(AdvanceRecoveryEntity)
    private readonly recoveryRepo: Repository<AdvanceRecoveryEntity>,
    private readonly payrollSettings: PayrollSettingsService,
    private readonly payRates: PayRatesService,
  ) {}

  /** The caller's factory's employees only (F5). */
  async findAll(factoryId: number): Promise<PublicEmployee[]> {
    const employees = await this.employeeRepo.find({
      where: { factoryId },
      order: { name: 'ASC' },
    });
    return employees.map((e) => this.toPublic(e));
  }

  async findById(id: string, factoryId: number): Promise<PublicEmployee> {
    return this.toPublic(await this.findEntity(id, factoryId));
  }

  /** An employee's pay history (Administration-Addendum §6) — `payRates: view`. */
  async payHistory(id: string, actor: Actor): Promise<PublicEmployeePay> {
    const factoryId = actorFactoryId(actor);
    await this.payRates.assertCanView(actor);
    return this.payRates.forEmployee(await this.findEntity(id, factoryId));
  }

  /** EMP-02 — Administrator only (portal: `employees: 'approve'`, Officer is view-only on the roster). */
  async create(dto: CreateEmployeeDto, actor: Actor): Promise<PublicEmployee> {
    this.assertAge18(dto.dob);
    this.assertHireDateNotFuture(dto.hireDate);
    const factoryId = actorFactoryId(actor);

    // NICs are unique across all factories until per-factory HR records (plan §20): a NIC
    // registered at another factory is refused with its own message, naming no factory
    const existing = await this.employeeRepo.findOne({
      where: { nic: dto.nic },
    });
    if (existing) {
      throw new ConflictException(
        existing.factoryId === factoryId
          ? `An employee with NIC "${dto.nic}" already exists.`
          : `NIC "${dto.nic}" is already registered at another factory. For now one person can have an HR record at only one factory.`,
      );
    }

    // Employee self-service login is out of scope for the portal (see Claude.md) —
    // `hasLogin` is just a flag, EXCEPT for Tea Collecting Agents: registering one provisions
    // their mobile login and puts them on the dispatch board (see AgentProvisioningService).
    const becomesAgent = isAgentRole(dto.role);
    // the agent joins the acting user's own factory; checked BEFORE anything is saved
    const agentFactoryId = becomesAgent ? factoryId : null;
    if (agentFactoryId !== null) {
      // fail BEFORE saving if the contact number already has a login
      await this.agentProvisioning.assertContactFree(dto.contact);
    }
    const employee = this.employeeRepo.create({
      userId: null,
      factoryId,
      name: dto.name,
      nic: dto.nic,
      dob: dto.dob,
      contact: dto.contact,
      address: dto.address,
      role: dto.role,
      department: dto.department,
      hireDate: dto.hireDate,
      employmentType: dto.employmentType,
      status: 'Active',
      bankName: dto.bank || null,
      bankBranch: dto.branch || null,
      bankAccount: dto.account || null,
      paymentMethod: dto.paymentMethod ?? 'bank',
      category: dto.category ?? 'factory',
      dayRate: String(dto.dayRate ?? 0),
      dayOtRate: String(dto.dayOtRate ?? 0),
      nightRate: String(dto.nightRate ?? 0),
      nightOtRate: String(dto.nightOtRate ?? 0),
      hasLogin: dto.hasLogin,
      lastUpdatedBy: actor.name,
      lastUpdatedOn: new Date(),
    });

    const saved = await this.employeeRepo.save(employee);
    let initialPassword: string | null = null;
    let initialPasswordExpiresAt: Date | undefined;
    if (agentFactoryId !== null) {
      try {
        ({ initialPassword, initialPasswordExpiresAt } =
          await this.agentProvisioning.provision(saved, agentFactoryId));
      } catch (err) {
        // never leave a registered-but-unprovisioned agent behind
        await this.employeeRepo.delete({ id: saved.id });
        throw err;
      }
    }
    // Administration-Addendum §6: the entered rates start this employee's pay history
    await this.payRates.recordRegistration(
      saved,
      {
        dayRate: dto.dayRate ?? 0,
        dayOtRate: dto.dayOtRate ?? 0,
        nightRate: dto.nightRate ?? 0,
        nightOtRate: dto.nightOtRate ?? 0,
      },
      actor.name,
    );
    await this.audit.record(actor, {
      action: 'Registered employee',
      module: 'Employee',
      record: formatEmployeeId(saved.id),
      recordHref: `/employees/${formatEmployeeId(saved.id)}`,
      details: `${dto.name} — ${dto.role}${becomesAgent ? ' (mobile login created, on the dispatch board)' : ''}`,
    });
    return {
      ...this.toPublic(saved),
      ...(initialPassword
        ? {
            initialPassword,
            initialPasswordExpiresAt: initialPasswordExpiresAt?.toISOString(),
          }
        : {}),
    };
  }

  /** EMP-04 — Administrator only, same as create. */
  async update(
    id: string,
    dto: UpdateEmployeeDto,
    actor: Actor,
  ): Promise<PublicEmployee> {
    this.assertAge18(dto.dob);
    this.assertHireDateNotFuture(dto.hireDate);
    const factoryId = actorFactoryId(actor);
    const employee = await this.findEntity(id, factoryId);
    if (dto.nic !== employee.nic) {
      const other = await this.employeeRepo.findOne({
        where: { nic: dto.nic },
      });
      if (other && other.id !== employee.id) {
        throw new ConflictException(
          other.factoryId === factoryId
            ? `An employee with NIC "${dto.nic}" already exists.`
            : `NIC "${dto.nic}" is already registered at another factory. For now one person can have an HR record at only one factory.`,
        );
      }
    }

    const wasAgent = isAgentRole(employee.role) && employee.status === 'Active';
    const becomesAgent = isAgentRole(dto.role);
    // becoming an agent: they join the acting user's own factory (checked before saving)
    const agentFactoryId = !wasAgent && becomesAgent ? factoryId : null;
    if (agentFactoryId !== null && employee.userId === null) {
      await this.agentProvisioning.assertContactFree(dto.contact);
    }

    employee.name = dto.name;
    employee.nic = dto.nic;
    employee.dob = dto.dob;
    employee.contact = dto.contact;
    employee.address = dto.address;
    employee.role = dto.role;
    employee.department = dto.department;
    employee.hireDate = dto.hireDate;
    employee.employmentType = dto.employmentType;
    employee.bankName = dto.bank || null;
    employee.bankBranch = dto.branch || null;
    employee.bankAccount = dto.account || null;
    employee.paymentMethod = dto.paymentMethod ?? employee.paymentMethod;
    employee.category = dto.category ?? employee.category;
    // Administration-Addendum §6: pay has a history and changes only through a pay change
    // (prepared, approved, effective-dated) — never by overwriting the rates here.
    const rateChange = (
      [
        [dto.dayRate, employee.dayRate],
        [dto.dayOtRate, employee.dayOtRate],
        [dto.nightRate, employee.nightRate],
        [dto.nightOtRate, employee.nightOtRate],
      ] as const
    ).some(([next, cur]) => next !== undefined && next !== Number(cur));
    if (rateChange) {
      throw new BadRequestException(
        'Pay rates can’t be edited here. Use “Change pay” on the employee or the Pay Rates tab, so the change is dated, approved and kept in the pay history.',
      );
    }
    employee.hasLogin = dto.hasLogin;
    employee.lastUpdatedBy = actor.name;
    employee.lastUpdatedOn = new Date();

    const saved = await this.employeeRepo.save(employee);

    // The role decides dispatch membership: becoming an agent provisions/re-enables their
    // identity; leaving the role frees their route and suspends the mobile login.
    let initialPassword: string | null = null;
    let initialPasswordExpiresAt: Date | undefined;
    let details: string | undefined;
    if (becomesAgent && saved.status === 'Active') {
      if (!wasAgent) {
        ({ initialPassword, initialPasswordExpiresAt } =
          await this.agentProvisioning.provision(
            saved,
            agentFactoryId ?? factoryId,
          ));
        details = 'Now a Tea Collecting Agent — on the dispatch board';
      } else {
        await this.agentProvisioning.syncContact(saved);
      }
    } else if (wasAgent) {
      const freed = await this.agentProvisioning.deprovision(saved);
      details = `No longer a Tea Collecting Agent — removed from dispatch${freed.length ? `, ${freed.length} route(s) now unassigned` : ''}`;
    }
    await this.audit.record(actor, {
      action: 'Updated employee details',
      module: 'Employee',
      record: formatEmployeeId(saved.id),
      recordHref: `/employees/${formatEmployeeId(saved.id)}`,
      details,
    });
    return {
      ...this.toPublic(saved),
      ...(initialPassword
        ? {
            initialPassword,
            initialPasswordExpiresAt: initialPasswordExpiresAt?.toISOString(),
          }
        : {}),
    };
  }

  /** Administrator only (portal: `employees: 'approve'`). */
  async deactivate(id: string, actor: Actor): Promise<PublicEmployee> {
    const employee = await this.findEntity(id, actorFactoryId(actor));
    const wasAgent = isAgentRole(employee.role);
    employee.status = 'Inactive';
    // their payroll for this month is the final one (outstanding advances flagged there)
    employee.deactivatedOn = localDate(new Date());
    employee.lastUpdatedBy = actor.name;
    employee.lastUpdatedOn = new Date();
    const saved = await this.employeeRepo.save(employee);
    // an inactive agent leaves the dispatch board, loses their route and can't sign in
    const freed = wasAgent
      ? await this.agentProvisioning.deprovision(saved)
      : [];
    await this.audit.record(actor, {
      action: 'Deactivated employee',
      module: 'Employee',
      record: formatEmployeeId(saved.id),
      recordHref: `/employees/${formatEmployeeId(saved.id)}`,
      details: wasAgent
        ? `Agent removed from dispatch${freed.length ? `; ${freed.length} route(s) now unassigned` : ''}`
        : undefined,
    });
    return this.toPublic(saved);
  }

  async listAttendance(
    factoryId: number,
    employeeId?: string,
    month?: string,
  ): Promise<PublicAttendance[]> {
    const all = await this.attendanceRepo.find({ where: { factoryId } });
    const employees = await this.employeeRepo.find({ where: { factoryId } });
    const empFilter = employeeId ? parseEmployeeId(employeeId) : null;
    const filtered = all.filter((a) => {
      if (empFilter !== null && a.employeeId !== empFilter) return false;
      if (month && !a.date.startsWith(month)) return false;
      return true;
    });
    return filtered.map((a) =>
      this.toPublicAttendance(
        a,
        employees.find((e) => e.id === a.employeeId),
      ),
    );
  }

  async listAdvances(): Promise<PublicAdvance[]> {
    const advances = await this.advanceRepo.find({
      order: { dateRequested: 'DESC' },
    });
    const recoveries = await this.recoveryRepo.find();
    return advances.map((a) => this.toPublicAdvance(a, recoveries));
  }

  /**
   * The issuing limit for a salary advance with TODAY's numbers (advances/advance-limits.ts):
   * the request form asks it first, then the request and — again — the approval are checked by
   * it. `excludeAdvanceId` = the request being approved (it isn't "another" open advance).
   */
  async salaryLimitVerdict(
    employeeId: number,
    opts: {
      amountRs?: number;
      excludeAdvanceId?: string;
      /** F5: only this factory's employee (another factory's is 404) */
      factoryId?: number;
    } = {},
    m?: EntityManager,
  ): Promise<AdvanceLimitVerdict> {
    const repo = <E extends ObjectLiteral>(
      entity: EntityTarget<E>,
      own: Repository<E>,
    ): Repository<E> => (m ? m.getRepository(entity) : own);
    const employees = repo(EmployeeEntity, this.employeeRepo);
    const payroll = repo(PayrollRunEntity, this.payrollRepo);
    const advancesRepo = repo(SalaryAdvanceEntity, this.advanceRepo);
    const recoveriesRepo = repo(AdvanceRecoveryEntity, this.recoveryRepo);
    const employee = await employees.findOne({
      where:
        opts.factoryId === undefined
          ? { id: employeeId }
          : { id: employeeId, factoryId: opts.factoryId },
    });
    if (!employee) {
      throw new NotFoundException(
        `No employee ${formatEmployeeId(employeeId)}.`,
      );
    }
    const [runs, advances, recoveries, settings] = await Promise.all([
      payroll.find({ where: { employeeId, status: 'Processed' } }),
      advancesRepo.find({ where: { employeeId } }),
      recoveriesRepo.find(),
      this.payrollSettings.get(employee.factoryId),
    ]);
    // the latest processed month that paid something (a row left out of a run never counts)
    const last = runs
      .filter((r) => !r.excludedReason && Number(r.gross) > 0)
      .sort((a, b) =>
        labelToKey(b.period).localeCompare(labelToKey(a.period)),
      )[0];
    const otherOpen: OpenAdvanceFact[] = advances
      .filter((a) => a.id !== opts.excludeAdvanceId)
      .sort((a, b) => b.dateRequested.localeCompare(a.dateRequested))
      .flatMap((a): OpenAdvanceFact[] => {
        if (a.status === 'Pending') {
          return [{ id: a.id, pending: true, remainingRs: Number(a.amount) }];
        }
        const left = remainingOf(a, recoveries);
        return left > 0
          ? [{ id: a.id, pending: false, remainingRs: left }]
          : [];
      });
    return salaryAdvanceLimit(
      {
        employeeName: employee.name,
        employeeStatus: employee.status,
        lastGross: last
          ? { amountRs: Number(last.gross), period: last.period }
          : null,
        otherOpen,
        amountRs: opts.amountRs,
      },
      settings,
    );
  }

  /** EMP-09/10 (request side) — Officer+ (portal: `advances: 'edit'`). No money moves yet. */
  async requestAdvance(
    dto: RequestAdvanceDto,
    actor: Actor,
  ): Promise<PublicAdvance> {
    const factoryId = actorFactoryId(actor);
    // another factory's employee is 404, the same as a missing one
    const employee = await this.findEntity(dto.employeeId, factoryId);
    const plan = await this.resolvePlan(
      factoryId,
      dto.amount,
      dto.repayment === 'installments'
        ? { installment: dto.installmentAmount, months: dto.months }
        : { installment: dto.amount },
      dto.startMonth,
    );

    // One transaction, the employee's lock first (common/money-locks.ts), as for an estate
    // advance: two requests at the same moment wait for each other, so the second sees the
    // first's Pending advance when it checks "one open advance at a time" and gets 409.
    const saved = await this.advanceRepo.manager.transaction(async (m) => {
      await lockPeople(m, { employeeIds: [employee.id] });
      // Active only, one open advance, the cap — refused with the numbers, nothing written
      const verdict = await this.salaryLimitVerdict(
        employee.id,
        { amountRs: dto.amount },
        m,
      );
      if (!verdict.ok) throw advanceLimitError(verdict);
      const repo = m.getRepository(SalaryAdvanceEntity);
      const row = await repo.save(
        repo.create({
          id: await freeBusinessId(m, SalaryAdvanceEntity, 'EMP-ADV'),
          factoryId,
          employeeId: employee.id,
          employeeName: employee.name,
          amount: String(dto.amount),
          reason: dto.reason,
          dateRequested: new Date().toISOString().slice(0, 10),
          status: 'Pending',
          deducted: false,
          installmentAmount: String(plan.installment),
          installmentMonths: plan.months,
          startPeriod: plan.startPeriod,
          requestedByUserId: actor.sub ?? null,
          requestedByName: actor.name,
        }),
      );
      await this.audit.record(
        actor,
        {
          action: `Requested advance Rs. ${dto.amount}`,
          module: 'Employee',
          record: row.id,
          recordHref: `/employees/advances/${row.id}`,
          details: `${employee.name} — ${dto.reason} — ${planText(plan)} — limit ${rs(verdict.limitRs ?? 0)}`,
        },
        m,
      );
      return row;
    });
    return this.toPublicAdvance(saved, []);
  }

  /** EMP-10 (approval side) — Officer or Administrator (portal: `advances: 'approve'` for both). */
  async decideAdvance(
    id: string,
    input: {
      decision: 'approve' | 'reject';
      reason?: string;
      installmentAmount?: number;
      months?: number;
      startMonth?: string;
      note?: string;
    },
    actor: Actor,
  ): Promise<PublicAdvance> {
    const { decision } = input;
    const why = input.reason?.trim() ?? '';
    if (decision === 'reject' && !why) {
      throw new BadRequestException(
        'A reason is required to reject an advance.',
      );
    }
    const factoryId = actorFactoryId(actor);
    // Which employee (it never changes), so the person can be locked first (common/money-locks).
    // Only the caller's factory's advances: another factory's is 404 and nothing of it is locked.
    const peek = await this.advanceRepo.findOne({ where: { id, factoryId } });
    if (!peek) {
      throw new NotFoundException(`No advance request "${id}".`);
    }

    // One transaction, in the fixed lock order: the employee, then the advance. Everything that
    // decides (still Pending, not your own, the limit with today's numbers) is checked inside
    // the locks, so two people deciding at once can't both win, and two advances for one
    // employee approved at once can't both pass the limit. The decision, the requester's inbox
    // item and the audit row commit together, or none does. The factory check and the advance's
    // row lock are one statement inside the transaction.
    const saved = await this.advanceRepo.manager.transaction(async (m) => {
      await lockPeople(m, { employeeIds: [peek.employeeId] });
      const advance = await loadOwnedForUpdate(
        m,
        SalaryAdvanceEntity,
        id,
        factoryId,
        `No advance request "${id}".`,
      );
      if (advance.status !== 'Pending') {
        throw new ConflictException(
          `Advance "${id}" has already been decided.`,
        );
      }

      let details = why
        ? `${advance.employeeName} — ${why}`
        : advance.employeeName;
      if (decision === 'approve') {
        // enforced here, not only by the disabled button
        const employee = await m.getRepository(EmployeeEntity).findOne({
          where: { id: advance.employeeId },
        });
        const check = selfApprovalCheck(
          advance.requestedByUserId,
          employee?.nic ?? null,
          actor,
        );
        if (check.blocked) throw new ForbiddenException(check.reason);

        // a Pending request is not money yet: checked again with today's numbers (a request
        // made before the limits existed too). Approved advances are never re-checked.
        const limit = await this.salaryLimitVerdict(
          advance.employeeId,
          { amountRs: Number(advance.amount), excludeAdvanceId: advance.id },
          m,
        );
        if (!limit.ok) throw advanceLimitError(limit);
        details += ` — within the limit ${rs(limit.limitRs ?? 0)}`;

        const amount = Number(advance.amount);
        const requested = {
          installment: Number(advance.installmentAmount ?? amount),
          startPeriod: advance.startPeriod,
        };
        const changing =
          input.installmentAmount !== undefined ||
          input.months !== undefined ||
          input.startMonth !== undefined;
        if (changing) {
          const plan = await this.resolvePlan(
            factoryId,
            amount,
            { installment: input.installmentAmount, months: input.months },
            input.startMonth ??
              (requested.startPeriod
                ? labelToKey(requested.startPeriod)
                : undefined),
            // the start already on the request may have passed by now: it stays allowed
            requested.startPeriod
              ? labelToKey(requested.startPeriod)
              : undefined,
          );
          const changed =
            plan.installment !== requested.installment ||
            plan.startPeriod !== requested.startPeriod;
          if (changed) {
            const note = input.note?.trim() ?? '';
            if (!note) {
              throw new BadRequestException(
                'A note is required when you change the repayment plan.',
              );
            }
            advance.installmentAmount = String(plan.installment);
            advance.installmentMonths = plan.months;
            advance.startPeriod = plan.startPeriod;
            advance.planChangeNote = note;
            details += ` — plan changed to ${planText(plan)}: ${note}`;
          }
        }
      }

      advance.status = decision === 'approve' ? 'Approved' : 'Rejected';
      advance.decidedBy = actor.name;
      advance.decidedOn = new Date();
      advance.decisionReason = why || null;

      const row = await m.getRepository(SalaryAdvanceEntity).save(advance);
      await toRequester(m, inboxActor(actor), advance.requestedByUserId, {
        type: 'advance_decided',
        title: `Salary advance ${decision === 'approve' ? 'approved' : 'rejected'} — ${advance.employeeName}`,
        body:
          decision === 'approve'
            ? `Rs. ${Number(advance.amount).toLocaleString('en-US')} approved by ${actor.name}.`
            : `Rejected by ${actor.name}: ${why}`,
        refType: 'salary_advance',
        refKey: advance.id,
      });
      // last: a failed audit write cancels the decision (money decisions are fail-closed)
      await this.audit.recordOrThrow(
        actor,
        {
          action: `${decision === 'approve' ? 'Approved' : 'Rejected'} advance Rs. ${Number(advance.amount)}`,
          module: 'Employee',
          record: row.id,
          recordHref: `/employees/advances/${row.id}`,
          details,
        },
        m,
      );
      return row;
    });
    return this.toPublicAdvance(
      saved,
      await this.recoveryRepo.find({ where: { advanceId: saved.id } }),
    );
  }

  /**
   * A repayment plan from what was typed (Salary-Advances-Addendum §10): an installment, or a
   * number of months (fills in the installment), from `startMonth` (default: next calendar
   * month). Installment ≤ advance; months ≤ the configured maximum.
   */
  private async resolvePlan(
    factoryId: number,
    amount: number,
    typed: { installment?: number; months?: number },
    startMonth?: string,
    startOnRecord?: string,
  ): Promise<{ installment: number; months: number; startPeriod: string }> {
    const thisMonth = localDate(new Date()).slice(0, 7);
    if (
      startMonth !== undefined &&
      startMonth < thisMonth &&
      startMonth !== startOnRecord
    ) {
      throw new BadRequestException(
        'The repayment can’t start in a month that has already passed.',
      );
    }
    const { maxInstallmentMonths } = await this.payrollSettings.get(factoryId);
    const installment =
      typed.installment ??
      (typed.months ? installmentForMonths(amount, typed.months) : amount);
    const error = planError(amount, installment, maxInstallmentMonths);
    if (error) throw new BadRequestException(error);
    const start = startMonth ?? addMonths(thisMonth, 1);
    return {
      installment,
      months: monthsForInstallment(amount, installment),
      startPeriod: keyToLabel(start),
    };
  }

  async listPayroll(
    factoryId: number,
    period?: string,
    status?: string,
  ): Promise<PublicPayrollRow[]> {
    // newest month first by the REAL month — the label sorts "September" before "July"
    const all = (await this.payrollRepo.find({ where: { factoryId } })).sort(
      (a, b) =>
        labelToKey(b.period).localeCompare(labelToKey(a.period)) ||
        a.employeeName.localeCompare(b.employeeName),
    );
    const filtered = all.filter((row) => {
      if (period && row.period !== period) return false;
      if (status && row.status !== status) return false;
      return true;
    });
    const ctx = {
      advances: await this.advanceRepo.find({ where: { factoryId } }),
      recoveries: await this.recoveryRepo.find(),
    };
    return filtered.map((r) => this.toPublicPayroll(r, ctx));
  }

  /**
   * EMP-11 — aggregates each Active employee's `employee_attendance` rows in
   * the period into hour buckets, multiplies by the employee's *current*
   * rates (snapshotted onto the row), and sums their Approved-but-not-yet-
   * deducted advances not reserved by another month into
   * `deductions.advances`, reserving them for this period. Upserts one row per
   * (employee, period) — regenerating a period leaves already-Processed rows
   * untouched (a processed run is immutable, mirrors Estates' settlements).
   * Officer+ (portal: `payroll: 'edit'`).
   */
  async generatePayroll(
    dto: GeneratePayrollDto,
    actor: Actor,
  ): Promise<PublicPayrollRow[]> {
    // the DTO refuses it already; kept here for callers that skip the HTTP pipe
    if (!isPeriodLabel(dto.period)) {
      throw new BadRequestException(PERIOD_LABEL_MESSAGE);
    }
    // Active employees, plus anyone who left during this month — their FINAL payroll
    const leftThisMonth = (e: EmployeeEntity) =>
      e.status !== 'Active' &&
      !!e.deactivatedOn &&
      this.inPeriod(e.deactivatedOn, dto.period);
    const inScope = (e: EmployeeEntity) =>
      e.status === 'Active' || leftThisMonth(e);
    // only the caller's factory's employees, advances and payroll rows
    const factoryId = actorFactoryId(actor);
    // who to lock: every employee the month could include (common/money-locks)
    const employeeIds = (
      await this.employeeRepo.find({ where: { factoryId } })
    ).map((e) => e.id);
    // One transaction, locks in the fixed order: the employees (id order), then the period's
    // payroll rows. Generate and Process for the same period then run one after the other, never
    // interleaved, and a row Processed meanwhile is never regenerated. The audit row is the last
    // write and a failure cancels the run. Everything is read with the factory again inside it.
    return this.payrollRepo.manager.transaction(async (m) => {
      await lockPeople(m, { employeeIds });
      const payrollTx = m.getRepository(PayrollRunEntity);
      await payrollTx.find({
        where: { period: dto.period, factoryId },
        lock: { mode: 'pessimistic_write' },
      });
      const employees = await m
        .getRepository(EmployeeEntity)
        .find({ where: { factoryId } });
      const attendance = await this.attendanceRepo.find();
      const advances = await m
        .getRepository(SalaryAdvanceEntity)
        .find({ where: { factoryId } });
      const existingRuns = await payrollTx.find({ where: { factoryId } });
      const recoveryTx = m.getRepository(AdvanceRecoveryEntity);
      const recoveries = await recoveryTx.find();
      const { advanceDeductionCapPct } =
        await this.payrollSettings.get(factoryId);
      const payVersions = await this.payRates.versions(factoryId);
      // never priced at Rs. 0 or at another factory's rate (M2)
      if (!payVersions.some((v) => v.scope === 'role')) {
        throw new BadRequestException(
          'Set the role pay rates first (Employees → Pay rates).',
        );
      }

      const results: PayrollRunEntity[] = [];
      // PR- references picked in this run, so two new rows never get the same one
      const takenIds = new Set<string>();
      const periodKey = labelToKey(dto.period);
      for (const employee of employees.filter(inScope)) {
        const isFinal = leftThisMonth(employee);
        const existing = existingRuns.find(
          (r) => r.employeeId === employee.id && r.period === dto.period,
        );
        if (existing && existing.status === 'Processed') {
          results.push(existing);
          continue;
        }

        const periodAttendance = attendance.filter(
          (a) =>
            a.employeeId === employee.id && this.inPeriod(a.date, dto.period),
        );
        const totals = sumHours(periodAttendance);

        // Administration-Addendum §6: each day is priced at the rates in force THAT day (role rate
        // or the employee's override); the snapshot shows the rates in force at the month's end.
        const { gross } = grossByDay(
          periodAttendance.map((a) => ({
            date: a.date,
            dayHours: Number(a.dayHours),
            dayOtHours: Number(a.dayOtHours),
            nightHours: Number(a.nightHours),
            nightOtHours: Number(a.nightOtHours),
          })),
          payVersions,
          employee,
        );
        const snapshot = payOn(
          payVersions,
          employee,
          monthEnd(periodKey),
        )?.rates;
        const dayRate = snapshot?.dayRate ?? 0;
        const dayOtRate = snapshot?.dayOtRate ?? 0;
        const nightRate = snapshot?.nightRate ?? 0;
        const nightOtRate = snapshot?.nightOtRate ?? 0;

        // Salary-Advances-Addendum §9: deduct only what the gross allows (the cap % of gross, after
        // other deductions) — the rest is carried forward, so net is never below Rs. 0. The row
        // reserves what it deducts, so the same money is never counted in a second month.
        const deductionsOther = Number(existing?.deductionsOther ?? 0);
        const plan = planMonthDeductions(
          advances,
          recoveries,
          employee.id,
          dto.period,
          gross,
          deductionsOther,
          advanceDeductionCapPct,
          // one installment a month from the plan's start month; a final payroll owes it all
          (a) => {
            const adv = a as SalaryAdvanceEntity;
            if (adv.startPeriod && periodKey < labelToKey(adv.startPeriod)) {
              return isFinal ? null : 0;
            }
            if (isFinal) return null;
            return adv.installmentAmount === null
              ? null
              : Number(adv.installmentAmount);
          },
        );
        const deductionsAdvances = plan.total;

        const missingBank = hasNoBankDetails(employee);

        if (existing) {
          existing.dayHours = String(totals.dayHours);
          existing.dayOtHours = String(totals.dayOtHours);
          existing.nightHours = String(totals.nightHours);
          existing.nightOtHours = String(totals.nightOtHours);
          existing.dayRate = String(dayRate);
          existing.dayOtRate = String(dayOtRate);
          existing.nightRate = String(nightRate);
          existing.nightOtRate = String(nightOtRate);
          existing.gross = String(gross);
          existing.deductionsAdvances = String(deductionsAdvances);
          existing.missingBank = missingBank;
          existing.isFinal = isFinal;
          const saved = await payrollTx.save(existing);
          await this.reserveMonth(
            saved,
            plan.lines,
            advances,
            recoveries,
            recoveryTx,
          );
          results.push(saved);
        } else {
          const created = payrollTx.create({
            id: await freeBusinessId(m, PayrollRunEntity, 'PR', {
              taken: takenIds,
            }),
            factoryId,
            employeeId: employee.id,
            employeeName: employee.name,
            period: dto.period,
            dayHours: String(totals.dayHours),
            dayOtHours: String(totals.dayOtHours),
            nightHours: String(totals.nightHours),
            nightOtHours: String(totals.nightOtHours),
            dayRate: String(dayRate),
            dayOtRate: String(dayOtRate),
            nightRate: String(nightRate),
            nightOtRate: String(nightOtRate),
            gross: String(gross),
            deductionsAdvances: String(deductionsAdvances),
            deductionsOther: '0',
            status: 'Pending',
            missingBank,
            isFinal,
          });
          const saved = await payrollTx.save(created);
          await this.reserveMonth(
            saved,
            plan.lines,
            advances,
            recoveries,
            recoveryTx,
          );
          results.push(saved);
        }
      }

      await this.audit.recordOrThrow(
        actor,
        {
          action: 'Generated payroll',
          module: 'Employee',
          record: dto.period,
          recordHref: '/employees/payroll',
          details: `${results.length} employee row(s)`,
        },
        m,
      );
      return results.map((r) =>
        this.toPublicPayroll(r, { advances, recoveries }),
      );
    });
  }

  /**
   * EMP-12 — processes every currently-Pending row (optionally scoped to one
   * period). A bank-paid employee with no bank details (checked LIVE, not the
   * generate-time snapshot) blocks the run unless the officer excludes them
   * with a reason (Payroll-Month-History-Addendum, Part C) — their row stays
   * Pending with the reason, audited; fix the details and the next run picks
   * it up. Included rows' reserved advances flip to `deducted` (stamped with the
   * recovered month). No
   * per-transaction bank charge is applied (resolved 2026-07-26 — see
   * Claude.md's Payment calculation section). Officer+ (portal: `payroll: 'edit'`).
   */
  async processPayroll(
    dto: ProcessPayrollDto,
    actor: Actor,
  ): Promise<PublicPayrollRow[]> {
    if (dto.period !== undefined && !isPeriodLabel(dto.period)) {
      throw new BadRequestException(PERIOD_LABEL_MESSAGE);
    }
    const isPending = (r: PayrollRunEntity) =>
      r.status === 'Pending' && (!dto.period || r.period === dto.period);
    // only the caller's factory's payroll rows
    const factoryId = actorFactoryId(actor);
    // whose rows these are, so the employees can be locked first (common/money-locks)
    const employeeIds = (await this.payrollRepo.find({ where: { factoryId } }))
      .filter(isPending)
      .map((r) => r.employeeId);
    // One transaction, locks in the fixed order: the employees (id order), then their Pending
    // payroll rows (FOR UPDATE). Every check below runs on the locked rows, so a second run
    // waits for the first and then finds nothing left to process; the run's rows, the
    // recoveries it takes, the inbox items and the audit rows (last) commit together or not at all.
    return this.payrollRepo.manager.transaction(async (m) => {
      await lockPeople(m, { employeeIds });
      const payroll = m.getRepository(PayrollRunEntity);
      const recoveriesTx = m.getRepository(AdvanceRecoveryEntity);
      const advancesTx = m.getRepository(SalaryAdvanceEntity);
      const pending = (
        await payroll.find({
          where: {
            status: 'Pending',
            factoryId,
            ...(dto.period ? { period: dto.period } : {}),
          },
          lock: { mode: 'pessimistic_write' },
        })
      ).filter(isPending);
      const employees = new Map(
        (
          await m.getRepository(EmployeeEntity).find({ where: { factoryId } })
        ).map((e) => [e.id, e]),
      );
      const blocked = pending.filter((r) =>
        hasNoBankDetails(employees.get(r.employeeId)),
      );
      const reasons = new Map(
        (dto.exclusions ?? []).map((x) => [x.employeeId, x.reason.trim()]),
      );
      const unexplained = blocked.filter(
        (r) => !reasons.get(formatEmployeeId(r.employeeId)),
      );
      if (unexplained.length > 0) {
        throw new ConflictException(
          `No bank details for ${unexplained.map((r) => r.employeeName).join(', ')} — ` +
            'add them, or exclude them from this run with a reason.',
        );
      }
      const eligible = pending.filter((r) => !blocked.includes(r));
      if (eligible.length === 0 && blocked.length === 0) {
        throw new ConflictException(
          'No pending payroll rows are ready to process.',
        );
      }

      // a row generated before the Rs. 0 floor could still be negative — never pay one out
      const negative = eligible.filter(
        (r) =>
          Number(r.gross) -
            Number(r.deductionsAdvances) -
            Number(r.deductionsOther) <
          0,
      );
      if (negative.length > 0) {
        throw new ConflictException(
          `Net payable is below Rs. 0 for ${negative.map((r) => r.employeeName).join(', ')} — ` +
            `recalculate ${dto.period ?? 'the month'} from attendance first.`,
        );
      }

      const now = new Date();
      const processed: PayrollRunEntity[] = [];
      const allAdvances = await advancesTx.find({ where: { factoryId } });
      const allRecoveries = await recoveriesTx.find();

      for (const row of blocked) {
        row.missingBank = true;
        row.excludedReason = reasons.get(formatEmployeeId(row.employeeId))!;
        row.excludedBy = actor.name;
        row.excludedOn = now;
        await payroll.save(row);
      }

      for (const row of eligible) {
        row.status = 'Processed';
        row.processedBy = actor.name;
        row.processedOn = now;
        row.payoutMethod =
          employees.get(row.employeeId)?.paymentMethod ?? 'bank';
        row.missingBank = false;
        row.excludedReason = null;
        row.excludedBy = null;
        row.excludedOn = null;
        processed.push(await payroll.save(row));

        // only what this row reserved — an advance approved after Generate waits for the next run
        const own = new Set(
          allAdvances
            .filter((a) => a.employeeId === row.employeeId)
            .map((a) => a.id),
        );
        for (const rec of allRecoveries.filter(
          (r) =>
            r.kind === 'payroll' &&
            r.status === 'reserved' &&
            r.period === row.period &&
            own.has(r.advanceId),
        )) {
          rec.status = 'recovered';
          rec.payrollRunId = row.id;
          await recoveriesTx.save(rec);
          const advance = allAdvances.find((a) => a.id === rec.advanceId)!;
          if (remainingOf(advance, allRecoveries) === 0 && !advance.deducted) {
            advance.deducted = true; // fully recovered
            await advancesTx.save(advance);
          }
        }
      }

      if (processed.length > 0) {
        const period = dto.period ?? 'every pending month';
        await toHolders(
          m,
          inboxActor(actor),
          { module: 'payroll', level: 'edit' },
          {
            type: 'payroll_processed',
            title: `Payroll processed — ${period}`,
            body: `${processed.length} employee(s) processed by ${actor.name}.`,
            refType: 'payroll_period',
            refKey: dto.period ?? 'all',
          },
        );
      }

      if (blocked.length > 0) {
        await this.audit.recordOrThrow(
          actor,
          {
            action: `Excluded ${blocked.length} employee(s) from payroll run`,
            module: 'Employee',
            record: dto.period ?? 'All pending periods',
            recordHref: '/employees/payroll',
            details: blocked
              .map((r) => `${r.employeeName}: ${r.excludedReason}`)
              .join('; '),
          },
          m,
        );
      }

      if (processed.length > 0) {
        await this.audit.recordOrThrow(
          actor,
          {
            action: 'Processed payroll run',
            module: 'Employee',
            record: dto.period ?? 'All pending periods',
            recordHref: '/employees/payroll',
            details: `${processed.length} employee(s)`,
          },
          m,
        );
      }
      return processed.map((r) =>
        this.toPublicPayroll(r, {
          advances: allAdvances,
          recoveries: allRecoveries,
        }),
      );
    });
  }

  /** With `factoryId`: only that factory's employee; another factory's is 404 like a missing one. */
  private async findEntity(
    formattedId: string,
    factoryId?: number,
  ): Promise<EmployeeEntity> {
    const id = parseEmployeeId(formattedId);
    const employee = Number.isNaN(id)
      ? null
      : await this.employeeRepo.findOne({
          where: factoryId === undefined ? { id } : { id, factoryId },
        });
    if (!employee) {
      throw new NotFoundException(`No employee "${formattedId}".`);
    }
    return employee;
  }

  private assertAge18(dob: string): void {
    const years =
      (Date.now() - new Date(dob).getTime()) / (365.25 * 24 * 3600 * 1000);
    if (years < 18) {
      throw new ConflictException('Employee must be 18 or older.');
    }
  }

  private assertHireDateNotFuture(hireDate: string): void {
    if (new Date(hireDate) > new Date()) {
      throw new ConflictException('Hire date cannot be in the future.');
    }
  }

  /** Fills omitted hour fields from `status` (Present→8 day, Half-day→4, else 0); explicit values always win. */

  /** Whether an attendance date (YYYY-MM-DD) falls within a period label like 'July 2026'. */
  private inPeriod(date: string, period: string): boolean {
    const parsed = new Date(`1 ${period}`);
    if (Number.isNaN(parsed.getTime())) return false;
    const [year, month] = date.split('-').map(Number);
    return year === parsed.getFullYear() && month === parsed.getMonth() + 1;
  }

  private toPublic(entity: EmployeeEntity): PublicEmployee {
    return {
      id: formatEmployeeId(entity.id),
      name: entity.name,
      nic: entity.nic,
      dob: entity.dob ?? '',
      contact: entity.contact ?? '',
      address: entity.address ?? '',
      role: entity.role,
      department: entity.department ?? '',
      hireDate: entity.hireDate ?? '',
      employmentType: entity.employmentType,
      status: entity.status,
      bank: {
        bank: entity.bankName ?? '',
        branch: entity.bankBranch ?? '',
        account: entity.bankAccount ?? '',
      },
      paymentMethod: entity.paymentMethod ?? 'bank',
      category: entity.category ?? 'factory',
      hasLogin: entity.hasLogin,
      lastUpdatedBy: entity.lastUpdatedBy ?? undefined,
      lastUpdatedOn: entity.lastUpdatedOn
        ? entity.lastUpdatedOn.toISOString()
        : undefined,
      rates: {
        day: Number(entity.dayRate),
        dayOt: Number(entity.dayOtRate),
        night: Number(entity.nightRate),
        nightOt: Number(entity.nightOtRate),
      },
    };
  }

  private toPublicAttendance(
    entity: EmployeeAttendanceEntity,
    employee: EmployeeEntity | undefined,
  ): PublicAttendance {
    return {
      employeeId: formatEmployeeId(entity.employeeId),
      employeeName: employee?.name ?? 'Unknown',
      date: entity.date,
      status: entity.status,
      dayHours: Number(entity.dayHours),
      dayOtHours: Number(entity.dayOtHours),
      nightHours: Number(entity.nightHours),
      nightOtHours: Number(entity.nightOtHours),
      markedBy: entity.markedBy ?? undefined,
    };
  }

  /**
   * Reserves `run`'s month of advance deductions (Salary-Advances-Addendum §9): one recovery row
   * per advance it plans for — `planned` vs `amount` is what's carried forward. Replaces this
   * month's earlier reservations (a Recalculate); recovered months are never touched.
   */
  private async reserveMonth(
    run: PayrollRunEntity,
    lines: { advanceId: string; planned: number; amount: number }[],
    advances: SalaryAdvanceEntity[],
    recoveries: AdvanceRecoveryEntity[],
    recoveryRepo: Repository<AdvanceRecoveryEntity>,
  ): Promise<void> {
    const own = new Set(
      advances.filter((a) => a.employeeId === run.employeeId).map((a) => a.id),
    );
    const mine = recoveries.filter(
      (r) =>
        r.kind === 'payroll' &&
        r.period === run.period &&
        r.status === 'reserved' &&
        own.has(r.advanceId),
    );
    for (const old of mine.filter(
      (r) => !lines.some((l) => l.advanceId === r.advanceId),
    )) {
      await recoveryRepo.remove(old);
      recoveries.splice(recoveries.indexOf(old), 1);
    }
    for (const line of lines) {
      let rec = mine.find((r) => r.advanceId === line.advanceId);
      if (!rec) {
        rec = recoveryRepo.create({
          advanceId: line.advanceId,
          kind: 'payroll',
          period: run.period,
          status: 'reserved',
          reference: null,
          paidOn: null,
          recordedBy: null,
        });
        recoveries.push(rec);
      }
      rec.payrollRunId = run.id;
      rec.plannedAmount = String(line.planned);
      rec.amount = String(line.amount);
      Object.assign(rec, await recoveryRepo.save(rec));
    }
  }

  toPublicAdvance(
    entity: SalaryAdvanceEntity,
    recoveries: AdvanceRecoveryEntity[],
  ): PublicAdvance {
    return {
      id: entity.id,
      employeeId: formatEmployeeId(entity.employeeId),
      employeeName: entity.employeeName,
      amount: Number(entity.amount),
      reason: entity.reason,
      dateRequested: entity.dateRequested,
      status: entity.status,
      decidedBy: entity.decidedBy ?? undefined,
      decidedOn: entity.decidedOn ? entity.decidedOn.toISOString() : undefined,
      decisionReason: entity.decisionReason ?? undefined,
      ...recoveryOf(entity, recoveries),
      ...this.planOf(entity, recoveries),
      requestedBy: entity.requestedByName ?? undefined,
      planChangeNote: entity.planChangeNote ?? undefined,
    };
  }

  /** The plan and its projection (advance-schedule.ts) — a Pending request shows the requested plan. */
  planOf(
    entity: SalaryAdvanceEntity,
    recoveries: AdvanceRecoveryEntity[],
  ): Pick<PublicAdvance, 'plan' | 'nextPeriod' | 'clearedPeriod'> {
    const amount = Number(entity.amount);
    const installment = Number(entity.installmentAmount ?? amount);
    const own = recoveries.filter((r) => r.advanceId === entity.id);
    // an advance from before plans existed starts in the first month that reserved it
    const startPeriod =
      entity.startPeriod ??
      own
        .filter((r) => r.kind === 'payroll' && r.period)
        .map((r) => r.period!)
        .sort((a, b) => labelToKey(a).localeCompare(labelToKey(b)))[0] ??
      null;
    const plan = {
      installment,
      months:
        entity.installmentMonths ?? monthsForInstallment(amount, installment),
      startPeriod,
    };
    if (entity.status === 'Rejected' || !startPeriod) {
      return { plan, nextPeriod: null, clearedPeriod: null };
    }
    const projection = projectSchedule(
      { amount, installment, startPeriod },
      own,
    );
    return {
      plan,
      nextPeriod: projection.nextPeriod,
      clearedPeriod: projection.clearedPeriod,
    };
  }

  private toPublicPayroll(
    entity: PayrollRunEntity,
    ctx?: {
      advances: SalaryAdvanceEntity[];
      recoveries: AdvanceRecoveryEntity[];
    },
  ): PublicPayrollRow {
    return {
      isFinal: entity.isFinal || undefined,
      advanceLines: ctx
        ? payslipAdvanceLines(
            entity.employeeId,
            entity.period,
            ctx.advances,
            ctx.recoveries,
          )
        : undefined,
      id: entity.id,
      employeeId: formatEmployeeId(entity.employeeId),
      employeeName: entity.employeeName,
      period: entity.period,
      gross: Number(entity.gross),
      deductions: {
        advances: Number(entity.deductionsAdvances),
        other: Number(entity.deductionsOther),
      },
      status: entity.status,
      missingBank: entity.missingBank || undefined,
      excludedReason: entity.excludedReason ?? undefined,
      shiftHours: {
        day: Number(entity.dayHours),
        dayOt: Number(entity.dayOtHours),
        night: Number(entity.nightHours),
        nightOt: Number(entity.nightOtHours),
      },
      rates: {
        day: Number(entity.dayRate),
        dayOt: Number(entity.dayOtRate),
        night: Number(entity.nightRate),
        nightOt: Number(entity.nightOtRate),
      },
    };
  }
}

/** 'Rs. 5,000 × 4 from December 2026' (one deduction: 'one deduction in December 2026') */
// The plan's wording now lives with the shared installment model (estate advances use it too).
export { planText };

/** 'YYYY-MM' → its last day. */
function monthEnd(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
