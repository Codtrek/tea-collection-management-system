import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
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
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { PortalPrincipal } from '../auth/jwt-payload.interface';
import { actorFactoryId } from '../auth/session-check';
import { DispatchAccessService } from '../dispatch/dispatch-access.service';
import { parseEmployeeId } from '../employees/employee-map';
import { UsersService } from '../users/users.service';
import {
  CalendarSettingsDto,
  CancelHolidayDto,
  DeclareHolidayDto,
  DecideRequestDto,
  HolidayDto,
  HolidayTypeDto,
  RestDayDto,
  WeeklyRuleDto,
} from './dto/holiday.dto';
import { type HolidayActor, HolidayService } from './holiday.service';
import { RequirePermission, ServiceChecked } from '../auth/permissions';
import { Scope } from '../auth/factory-scope';

type AuthedRequest = Request & { user: PortalPrincipal };

/**
 * The holiday calendar (Attendance-Leave-Addendum §4). Reading needs `holidayCalendar: view`;
 * every change is decided in HolidayService by the permission matrix (holiday-permissions.ts):
 * `holidayCalendar` edit / approve and `holidayStatutory` for Poya / public holidays.
 */
@Scope('factory', 'holidays')
@Controller('holidays')
@UseGuards(JwtAuthGuard)
export class HolidaysController {
  constructor(
    private readonly holidays: HolidayService,
    private readonly access: DispatchAccessService,
    private readonly users: UsersService,
  ) {}

  @RequirePermission('holidayCalendar', 'holidayStatutory', 'attendance')
  @Get()
  async year(@Query('year') year: string, @Req() req: AuthedRequest) {
    await this.view(req);
    const y = Number(year) || new Date().getFullYear();
    return this.holidays.year(y, await this.actor(req));
  }

  /** The day drawer: holidays, requests, day type per category and the impact. */
  @RequirePermission('holidayCalendar', 'holidayStatutory', 'attendance')
  @Get('day/:date')
  async day(@Param('date') date: string, @Req() req: AuthedRequest) {
    await this.view(req);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new BadRequestException('Use a date like 2026-11-05.');
    }
    return this.holidays.day(date, await this.actor(req));
  }

  @ServiceChecked(
    'holidayCalendar / holidayStatutory rules incl. the approval flow (HolidayService.gate)',
  )
  @Scope('factory', 'settings')
  @Patch('settings')
  async settings(@Body() dto: CalendarSettingsDto, @Req() req: AuthedRequest) {
    await this.holidays.setWeekStartsOn(
      dto.weekStartsOn,
      await this.actor(req),
    );
  }

  /** Requests and emergency reviews (pending first) — the Administrator's "Pending approvals". */
  @RequirePermission('holidayCalendar', 'holidayStatutory', 'attendance')
  @Get('requests')
  async requests(@Req() req: AuthedRequest) {
    await this.view(req);
    return this.holidays.listRequests(actorFactoryId(req.user));
  }

  @ServiceChecked(
    'holidayCalendar / holidayStatutory rules incl. the approval flow (HolidayService.gate)',
  )
  @Post('requests/:id/approve')
  async approve(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: DecideRequestDto,
    @Req() req: AuthedRequest,
  ) {
    return this.holidays.decideRequest(
      id,
      'approve',
      dto.reason,
      await this.actor(req),
    );
  }

  @ServiceChecked(
    'holidayCalendar / holidayStatutory rules incl. the approval flow (HolidayService.gate)',
  )
  @Post('requests/:id/reject')
  async reject(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: DecideRequestDto,
    @Req() req: AuthedRequest,
  ) {
    return this.holidays.decideRequest(
      id,
      'reject',
      dto.reason,
      await this.actor(req),
    );
  }

  /** Last year's Poya / public names, dates blank — the template for a new year. */
  @RequirePermission('holidayCalendar', 'holidayStatutory', 'attendance')
  @Get('template')
  async template(@Query('from') from: string, @Req() req: AuthedRequest) {
    await this.view(req);
    return this.holidays.template(Number(from));
  }

  @ServiceChecked(
    'holidayCalendar / holidayStatutory rules incl. the approval flow (HolidayService.gate)',
  )
  @Post()
  async create(@Body() dto: HolidayDto, @Req() req: AuthedRequest) {
    return this.holidays.create(dto, await this.actor(req));
  }

  @ServiceChecked(
    'holidayCalendar / holidayStatutory rules incl. the approval flow (HolidayService.gate)',
  )
  @Put(':id')
  async update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: HolidayDto,
    @Req() req: AuthedRequest,
  ) {
    return this.holidays.update(id, dto, await this.actor(req));
  }

  @ServiceChecked(
    'holidayCalendar / holidayStatutory rules incl. the approval flow (HolidayService.gate)',
  )
  @Delete(':id')
  async cancel(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CancelHolidayDto,
    @Req() req: AuthedRequest,
  ) {
    await this.holidays.cancel(id, dto?.reason, await this.actor(req));
  }

  @ServiceChecked(
    'holidayCalendar / holidayStatutory rules incl. the approval flow (HolidayService.gate)',
  )
  @Patch('types/:type')
  async updateType(
    @Param('type') type: 'poya' | 'public' | 'weekly' | 'closure',
    @Body() dto: HolidayTypeDto,
    @Req() req: AuthedRequest,
  ) {
    await this.holidays.updateType(type, dto, await this.actor(req));
  }

  @ServiceChecked(
    'holidayCalendar / holidayStatutory rules incl. the approval flow (HolidayService.gate)',
  )
  @Scope('factory', 'settings')
  @Post('weekly')
  async weekly(@Body() dto: WeeklyRuleDto, @Req() req: AuthedRequest) {
    return this.holidays.setWeeklyRule(dto, await this.actor(req));
  }

  @ServiceChecked(
    'holidayCalendar / holidayStatutory rules incl. the approval flow (HolidayService.gate)',
  )
  @Post('rest-days/:employeeId')
  async restDay(
    @Param('employeeId') employeeId: string,
    @Body() dto: RestDayDto,
    @Req() req: AuthedRequest,
  ) {
    await this.holidays.setRestDay(
      parseEmployeeId(employeeId),
      dto,
      await this.actor(req),
    );
  }

  /** What declaring would touch (attendance already marked, route days) — before confirming. */
  @ServiceChecked(
    'holidayCalendar / holidayStatutory rules incl. the approval flow (HolidayService.gate)',
  )
  @Post('declare/preview')
  async declarePreview(
    @Body() dto: DeclareHolidayDto,
    @Req() req: AuthedRequest,
  ) {
    await this.access.require(
      req.user.role,
      'edit',
      'declare a holiday',
      'holidayCalendar',
    );
    return this.holidays.declarePreview(dto, actorFactoryId(req.user));
  }

  @ServiceChecked(
    'holidayCalendar / holidayStatutory rules incl. the approval flow (HolidayService.gate)',
  )
  @Post('declare')
  async declare(@Body() dto: DeclareHolidayDto, @Req() req: AuthedRequest) {
    return this.holidays.declare(dto, await this.actor(req));
  }

  @ServiceChecked(
    'holidayCalendar / holidayStatutory rules incl. the approval flow (HolidayService.gate)',
  )
  @Delete('declared/:group')
  async cancelDeclared(
    @Param('group') group: string,
    @Body() dto: CancelHolidayDto,
    @Req() req: AuthedRequest,
  ) {
    await this.holidays.cancelDeclared(
      group,
      dto?.reason,
      await this.actor(req),
    );
  }

  private async view(req: AuthedRequest): Promise<void> {
    await this.access.require(
      req.user.role,
      'view',
      'see the holiday calendar',
      'holidayCalendar',
    );
  }

  private async actor(req: AuthedRequest): Promise<HolidayActor> {
    const profile = await this.users.getProfile(Number(req.user.sub));
    return {
      name: profile?.name ?? 'Unknown',
      role: req.user.role,
      sub: Number(req.user.sub),
      factoryId: req.user.factoryId,
    };
  }
}
