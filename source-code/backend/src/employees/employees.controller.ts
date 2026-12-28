import {
  type AttendanceDay,
  type AttendanceMonth,
  AttendanceService,
} from './attendance.service';
import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  parseLimitAmount,
  type AdvanceLimitVerdict,
} from '../advances/advance-limits';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AgentHistoryService } from '../dispatch/agent-history.service';
import { DispatchAccessService } from '../dispatch/dispatch-access.service';
import { AgentFertilizerHistoryService } from '../fertilizer/agent-fertilizer-history.service';
import type { PortalPrincipal } from '../auth/jwt-payload.interface';
import { UsersService } from '../users/users.service';
import { AGENT_JOB_ROLE, EMPLOYEE_ROLES } from './employee-roles';
import { CreateEmployeeDto } from './dto/create-employee.dto';
import { DecideAdvanceDto } from './dto/decide-advance.dto';
import { GeneratePayrollDto } from './dto/generate-payroll.dto';
import { MarkAttendanceDto } from './dto/mark-attendance.dto';
import { ProcessPayrollDto } from './dto/process-payroll.dto';
import { RequestAdvanceDto } from './dto/request-advance.dto';
import { UpdateEmployeeDto } from './dto/update-employee.dto';
import {
  parseEmployeeId,
  type PublicAdvance,
  type PublicAttendance,
  type PublicEmployee,
  type PublicPayrollRow,
} from './employee-map';
import { type Actor, EmployeesService } from './employees.service';
import {
  PayAdjustmentDecisionDto,
  PayAdjustmentDto,
} from './dto/pay-adjustment.dto';
import {
  PayAdjustmentService,
  type PublicPayAdjustment,
  type PublicPreview,
} from './pay-adjustment.service';
import {
  PayRatesService,
  type PublicEmployeePay,
  type PublicRolePay,
} from './pay-rates.service';
import type {
  AdvanceListResult,
  AdvanceSort,
  AdvanceTab,
} from './advance-view';
import { localDate } from '../dispatch/dispatch-map';
import {
  PAYROLL_ISSUES,
  type PayrollIssue,
  type PayrollMonthResult,
  type PayrollSort,
} from './payroll-view';
import { PayrollViewService } from './payroll-view.service';
import {
  type PayrollSettings,
  PayrollSettingsService,
} from './payroll-settings.service';
import {
  AdvancePlanService,
  type PublicReschedule,
} from './advance-plan.service';
import {
  CashRepaymentDto,
  DecideRescheduleDto,
  RescheduleAdvanceDto,
} from './dto/advance-change.dto';
import {
  type AdvanceDetail,
  AdvanceViewService,
  type EmployeeAdvances,
} from './advance-view.service';
import {
  RequirePermission,
  RequirePermissionLevel,
  ServiceChecked,
} from '../auth/permissions';
import { Scope } from '../auth/factory-scope';
import { actorFactoryId } from '../auth/session-check';

type AuthedRequest = Request & { user: PortalPrincipal };

const ADVANCE_TABS: readonly string[] = [
  'decide',
  'approved',
  'rejected',
  'all',
];
const PAYROLL_SORTS: readonly string[] = [
  'employee',
  'gross',
  'deductions',
  'net',
];
const ADVANCE_SORTS: readonly string[] = [
  'date',
  'amount',
  'employee',
  'remaining',
];

@Scope('factory', 'people')
@Controller('employees')
@UseGuards(JwtAuthGuard)
export class EmployeesController {
  constructor(
    private readonly employeesService: EmployeesService,
    private readonly usersService: UsersService,
    private readonly agentHistory: AgentHistoryService,
    private readonly access: DispatchAccessService,
    private readonly agentFertilizer: AgentFertilizerHistoryService,
    private readonly advanceView: AdvanceViewService,
    private readonly payrollView: PayrollViewService,
    private readonly advancePlans: AdvancePlanService,
    private readonly payrollSettings: PayrollSettingsService,
    private readonly attendance: AttendanceService,
    private readonly payRates: PayRatesService,
    private readonly payAdjustments_: PayAdjustmentService,
  ) {}

  // Static segments (attendance/advances/payroll) are registered before the
  // `:id` catch-all so they don't get swallowed by it.

  @RequirePermission('attendance')
  @Get('attendance')
  listAttendance(
    @Req() req: AuthedRequest,
    @Query('employeeId') employeeId?: string,
    @Query('month') month?: string,
  ): Promise<PublicAttendance[]> {
    return this.employeesService.listAttendance(
      actorFactoryId(req.user),
      employeeId,
      month,
    );
  }

  /**
   * Attendance-Leave-Addendum Phase 1 — the month grid (`month=YYYY-MM`; filters run here) and the
   * one-date view used by the Day tab and the daily entry page.
   */
  @RequirePermission('attendance')
  @Get('attendance/month')
  attendanceMonth(
    @Req() req: AuthedRequest,
    @Query('month') month: string,
    @Query('search') search?: string,
    @Query('role') role?: string,
    @Query('routeId') routeId?: string,
    @Query('unmarked') unmarked?: string,
    @Query('employeeId') employeeId?: string,
  ): Promise<AttendanceMonth> {
    return this.attendance.month(month, actorFactoryId(req.user), {
      search,
      role: role || undefined,
      routeId: routeId ? Number(routeId) : undefined,
      unmarked: unmarked === 'true' || unmarked === '1',
      employeeId: employeeId || undefined,
    });
  }

  @RequirePermission('attendance')
  @Get('attendance/day')
  attendanceDay(
    @Req() req: AuthedRequest,
    @Query('date') date: string,
  ): Promise<AttendanceDay> {
    return this.attendance.day(date, null, actorFactoryId(req.user));
  }

  /** Roll-call for one date — no future dates, the edit window, payroll lock, holiday rules. */
  @ServiceChecked('attendance key + past-day edit window (AttendanceService)')
  @Post('attendance')
  async markAttendance(
    @Body() dto: MarkAttendanceDto,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    return this.attendance.mark(dto, await this.resolveActor(req));
  }

  /**
   * EMP-10 (Salary-Advances-Addendum) — tab + request-date range + filters, server-side.
   * "Needs decision" (tab=decide) ignores the range so an old pending request is never hidden.
   */
  @RequirePermission('advances')
  @Scope('factory', 'money')
  @Get('advances')
  listAdvances(
    @Req() req: AuthedRequest,
    @Query('tab') tab?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('search') search?: string,
    @Query('role') role?: string,
    @Query('routeId') routeId?: string,
    @Query('min') min?: string,
    @Query('max') max?: string,
    @Query('sort') sort?: string,
    @Query('dir') dir?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ): Promise<AdvanceListResult> {
    const isDate = (v?: string) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
    const num = (v?: string) =>
      v !== undefined && v !== '' && !Number.isNaN(Number(v))
        ? Number(v)
        : undefined;
    return this.advanceView.list(
      {
        tab: (ADVANCE_TABS.includes(tab ?? '') ? tab : 'all') as AdvanceTab,
        from: isDate(from) ? from : undefined,
        to: isDate(to) ? to : undefined,
        search,
        role: role || undefined,
        routeId: num(routeId),
        min: num(min),
        max: num(max),
        sort: ADVANCE_SORTS.includes(sort ?? '')
          ? (sort as AdvanceSort)
          : undefined,
        dir: dir === 'asc' || dir === 'desc' ? dir : undefined,
        page: num(page),
        limit: num(limit),
      },
      actorFactoryId(req.user),
    );
  }

  /** The repayment rules the request form validates against (the server checks again). */
  @RequirePermission('advances')
  @Scope('factory', 'money')
  @Get('advances/settings')
  advanceSettings(@Req() req: AuthedRequest): Promise<PayrollSettings> {
    return this.payrollSettings.get(actorFactoryId(req.user));
  }

  @RequirePermission('advances')
  @Scope('factory', 'money')
  @Get('advances/:id')
  async advanceDetail(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
  ): Promise<AdvanceDetail> {
    return this.advanceView.detail(id, await this.resolveActor(req));
  }

  /** Ask to change an approved plan — someone else approves (Salary-Advances-Addendum §10). */
  @RequirePermissionLevel('edit', 'advances')
  @Scope('factory', 'money')
  @Post('advances/:id/reschedules')
  async requestReschedule(
    @Param('id') id: string,
    @Body() dto: RescheduleAdvanceDto,
    @Req() req: AuthedRequest,
  ): Promise<PublicReschedule> {
    return this.advancePlans.requestReschedule(
      id,
      dto,
      await this.resolveActor(req),
    );
  }

  @RequirePermissionLevel('approve', 'advances')
  @Scope('factory', 'money')
  @Patch('advances/:id/reschedules/:rid/decide')
  async decideReschedule(
    @Param('id') id: string,
    @Param('rid') rid: string,
    @Body() dto: DecideRescheduleDto,
    @Req() req: AuthedRequest,
  ): Promise<PublicAdvance> {
    return this.advancePlans.decideReschedule(
      id,
      Number(rid),
      dto,
      await this.resolveActor(req),
    );
  }

  /** An early repayment in cash, recorded by an officer. */
  @RequirePermissionLevel('edit', 'advances')
  @Scope('factory', 'money')
  @Post('advances/:id/repayments')
  async recordRepayment(
    @Param('id') id: string,
    @Body() dto: CashRepaymentDto,
    @Req() req: AuthedRequest,
  ): Promise<PublicAdvance> {
    return this.advancePlans.recordCashRepayment(
      id,
      dto,
      await this.resolveActor(req),
    );
  }

  @RequirePermissionLevel('edit', 'advances')
  @Scope('factory', 'money')
  @Post('advances')
  async requestAdvance(
    @Body() dto: RequestAdvanceDto,
    @Req() req: AuthedRequest,
  ): Promise<PublicAdvance> {
    return this.employeesService.requestAdvance(
      dto,
      await this.resolveActor(req),
    );
  }

  @RequirePermissionLevel('approve', 'advances')
  @Scope('factory', 'money')
  @Patch('advances/:id/decide')
  async decideAdvance(
    @Param('id') id: string,
    @Body() dto: DecideAdvanceDto,
    @Req() req: AuthedRequest,
  ): Promise<PublicAdvance> {
    return this.employeesService.decideAdvance(
      id,
      dto,
      await this.resolveActor(req),
    );
  }

  @RequirePermission('payroll')
  @Scope('factory', 'money')
  @Get('payroll')
  listPayroll(
    @Req() req: AuthedRequest,
    @Query('period') period?: string,
    @Query('status') status?: string,
  ): Promise<PublicPayrollRow[]> {
    return this.employeesService.listPayroll(
      actorFactoryId(req.user),
      period,
      status,
    );
  }

  /**
   * Payroll by month, Part C — one month (`YYYY-MM`, default: the current month) with live data
   * problems, server-side filters and sort, a whole-month summary and the readiness badge.
   */
  @RequirePermission('payroll')
  @Scope('factory', 'money')
  @Get('payroll/month')
  payrollMonth(
    @Req() req: AuthedRequest,
    @Query('month') month?: string,
    @Query('search') search?: string,
    @Query('role') role?: string,
    @Query('routeId') routeId?: string,
    @Query('status') status?: string,
    @Query('issues') issues?: string,
    @Query('method') method?: string,
    @Query('sort') sort?: string,
    @Query('dir') dir?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ): Promise<PayrollMonthResult> {
    const num = (v?: string) =>
      v !== undefined && v !== '' && !Number.isNaN(Number(v))
        ? Number(v)
        : undefined;
    return this.payrollView.month(
      {
        month:
          month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)
            ? month
            : localDate(new Date()).slice(0, 7),
        search,
        role: role || undefined,
        routeId: num(routeId),
        status:
          status === 'Pending' || status === 'Processed' ? status : undefined,
        issues: (issues ?? '')
          .split(',')
          .filter((i): i is PayrollIssue =>
            PAYROLL_ISSUES.includes(i as PayrollIssue),
          ),
        method: method === 'bank' || method === 'cash' ? method : undefined,
        sort: PAYROLL_SORTS.includes(sort ?? '')
          ? (sort as PayrollSort)
          : undefined,
        dir: dir === 'asc' || dir === 'desc' ? dir : undefined,
        page: num(page),
        limit: num(limit),
      },
      actorFactoryId(req.user),
    );
  }

  @RequirePermissionLevel('edit', 'payroll')
  @Scope('factory', 'money')
  @Post('payroll/generate')
  async generatePayroll(
    @Body() dto: GeneratePayrollDto,
    @Req() req: AuthedRequest,
  ): Promise<PublicPayrollRow[]> {
    return this.employeesService.generatePayroll(
      dto,
      await this.resolveActor(req),
    );
  }

  @RequirePermissionLevel('approve', 'payroll')
  @Scope('factory', 'money')
  @Post('payroll/process')
  async processPayroll(
    @Body() dto: ProcessPayrollDto,
    @Req() req: AuthedRequest,
  ): Promise<PublicPayrollRow[]> {
    return this.employeesService.processPayroll(
      dto,
      await this.resolveActor(req),
    );
  }

  /** Pay Rates (Administration-Addendum §6): every role's rate, next change and people — `payRates: view`. */
  @RequirePermission('payRates')
  @Get('pay-rates')
  async payRateRoles(@Req() req: AuthedRequest): Promise<PublicRolePay[]> {
    const actor = await this.resolveActor(req);
    await this.payRates.assertCanView(actor.role);
    return this.payRates.roles(actorFactoryId(actor));
  }

  /* ── Pay adjustments (Administration-Addendum §8): Manager prepares, Administrator approves ── */

  @RequirePermission('payRates')
  @Scope('factory', 'money')
  @Get('pay-adjustments')
  async payAdjustments(
    @Req() req: AuthedRequest,
  ): Promise<PublicPayAdjustment[]> {
    return this.payAdjustments_.list(await this.resolveActor(req));
  }

  /** What a change would do, per employee, before it is prepared — nothing is saved. */
  @ServiceChecked('payRates key (PayRatesService); preview, nothing saved')
  @Scope('factory', 'money')
  @Post('pay-adjustments/preview')
  async previewPayAdjustment(
    @Body() dto: PayAdjustmentDto,
    @Req() req: AuthedRequest,
  ): Promise<PublicPreview> {
    return this.payAdjustments_.preview(dto, await this.resolveActor(req));
  }

  @ServiceChecked('payRates key (PayRatesService)')
  @Scope('factory', 'money')
  @Post('pay-adjustments')
  async preparePayAdjustment(
    @Body() dto: PayAdjustmentDto,
    @Req() req: AuthedRequest,
  ): Promise<PublicPayAdjustment> {
    return this.payAdjustments_.prepare(dto, await this.resolveActor(req));
  }

  @ServiceChecked('payRates key; Administrator approves (PayRatesService)')
  @Scope('factory', 'money')
  @Patch('pay-adjustments/:aid/decide')
  async decidePayAdjustment(
    @Param('aid', ParseIntPipe) aid: number,
    @Body() dto: PayAdjustmentDecisionDto,
    @Req() req: AuthedRequest,
  ): Promise<PublicPayAdjustment> {
    return this.payAdjustments_.decide(
      aid,
      dto.decision,
      dto.reason,
      await this.resolveActor(req),
    );
  }

  /** Single source for the role dropdown — and which title makes someone a collection agent. */
  @RequirePermission(
    'employees',
    'attendance',
    'payroll',
    'advances',
    'payRates',
    'performance',
  )
  @Get('roles')
  roles(): { roles: string[]; agentRole: string } {
    return { roles: [...EMPLOYEE_ROLES], agentRole: AGENT_JOB_ROLE };
  }

  @RequirePermission(
    'employees',
    'attendance',
    'payroll',
    'advances',
    'payRates',
    'performance',
  )
  @Get()
  findAll(@Req() req: AuthedRequest): Promise<PublicEmployee[]> {
    return this.employeesService.findAll(actorFactoryId(req.user));
  }

  @RequirePermissionLevel('approve', 'employees')
  @Post()
  async create(
    @Body() dto: CreateEmployeeDto,
    @Req() req: AuthedRequest,
  ): Promise<PublicEmployee> {
    return this.employeesService.create(dto, await this.resolveActor(req));
  }

  @RequirePermission(
    'employees',
    'attendance',
    'payroll',
    'advances',
    'payRates',
    'performance',
  )
  @Get(':id')
  findOne(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
  ): Promise<PublicEmployee> {
    return this.employeesService.findById(id, actorFactoryId(req.user));
  }

  /**
   * A collection agent's history (Employee detail → Collections tab): collected deliveries with
   * grade lines, plus "Covering Route X" where they covered. Paginated, last 90 days by default.
   * Needs BOTH employee and collection access.
   */
  /** An employee's pay: in force today, next change, history (Administration-Addendum §6). */
  @RequirePermission('payRates', 'payroll')
  @Get(':id/pay')
  async employeePay(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
  ): Promise<PublicEmployeePay> {
    return this.employeesService.payHistory(id, await this.resolveActor(req));
  }

  /** An employee's advances and outstanding balance (advance-balance.ts — same as payroll). */
  @RequirePermission('advances')
  @Get(':id/advances')
  employeeAdvances(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
  ): Promise<EmployeeAdvances> {
    return this.advanceView.forEmployee(id, actorFactoryId(req.user));
  }

  /**
   * The salary advance limit for a NEW request (advances/advance-limits.ts), shown on the form
   * before submitting: "You can request up to Rs. 32,500: …", or why not. The request is checked
   * again on submit and at approval.
   */
  @RequirePermissionLevel('edit', 'advances')
  @Get(':id/advance-limit')
  advanceLimit(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
    @Query('amount') amount?: string,
  ): Promise<AdvanceLimitVerdict> {
    return this.employeesService.salaryLimitVerdict(parseEmployeeId(id), {
      amountRs: parseLimitAmount(amount),
      factoryId: actorFactoryId(req.user),
    });
  }

  @RequirePermission('employees')
  @Get(':id/collections')
  async collections(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    await this.access.require(
      req.user.role,
      'view',
      'view employees',
      'employees',
    );
    await this.access.require(
      req.user.role,
      'view',
      'view collections',
      'collection',
    );
    const employeeId = parseEmployeeId(id);
    if (!Number.isInteger(employeeId)) {
      throw new NotFoundException(`No employee with ID “${id}”.`);
    }
    // F5: another factory's employee is 404, the same as a missing one
    await this.employeesService.findById(id, actorFactoryId(req.user));
    return this.agentHistory.history(employeeId, {
      from,
      to,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  /**
   * A collection agent's fertilizer deliveries (Employee detail → Fertilizer deliveries tab):
   * finished attempts he was handed — delivered, part delivered or failed. Same paging as
   * Collections. Needs BOTH employee and fertilizer access.
   */
  @RequirePermission('employees')
  @Get(':id/fertilizer-deliveries')
  async fertilizerDeliveries(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    await this.access.require(
      req.user.role,
      'view',
      'view employees',
      'employees',
    );
    await this.access.require(
      req.user.role,
      'view',
      'view fertilizer',
      'fertilizer',
    );
    const employeeId = parseEmployeeId(id);
    if (!Number.isInteger(employeeId)) {
      throw new NotFoundException(`No employee with ID “${id}”.`);
    }
    // F5: another factory's employee is 404, the same as a missing one
    await this.employeesService.findById(id, actorFactoryId(req.user));
    return this.agentFertilizer.history(employeeId, {
      from,
      to,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @RequirePermissionLevel('approve', 'employees')
  @Put(':id')
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateEmployeeDto,
    @Req() req: AuthedRequest,
  ): Promise<PublicEmployee> {
    return this.employeesService.update(id, dto, await this.resolveActor(req));
  }

  @RequirePermissionLevel('approve', 'employees')
  @Patch(':id/deactivate')
  async deactivate(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
  ): Promise<PublicEmployee> {
    return this.employeesService.deactivate(id, await this.resolveActor(req));
  }

  /** Resolves the JWT's `sub` to the acting user's display name + role for stamping. */
  private async resolveActor(req: AuthedRequest): Promise<Actor> {
    const sub = Number(req.user.sub);
    const [profile, nic] = await Promise.all([
      this.usersService.getProfile(sub),
      this.usersService.getNic(sub),
    ]);
    return {
      name: profile?.name ?? 'Unknown',
      role: req.user.role,
      sub,
      nic,
      factoryId: req.user.factoryId,
    };
  }
}
