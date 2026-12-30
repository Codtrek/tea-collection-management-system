import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { parseEstateId } from '../estates/estate-map';
import { UsersService } from '../users/users.service';
import {
  CreateCoverRequestDto,
  MarkAbsentDto,
  MoveScheduleDateDto,
  ReassignRouteDto,
  ScheduleOverrideDto,
  SetWeekdaysDto,
} from './dto/dispatch.dto';
import { DispatchAccessService } from './dispatch-access.service';
import { localDate } from './dispatch-map';
import { DispatchService, type DispatchActor } from './dispatch.service';
import { RouteScheduleService } from './route-schedule.service';
import { RequirePermission, ServiceChecked } from '../auth/permissions';
import { Scope } from '../auth/factory-scope';
import { actorFactoryId } from '../auth/session-check';

type AuthedRequest = Request & { user: JwtPayload & { factoryId?: number } };

/**
 * Portal-facing dispatch API. Every route is gated by the data-driven `dispatch` level, and
 * works on the caller's factory only: another factory's route, agent, estate or schedule change
 * answers 404, the same as a missing one.
 */
@Scope('factory', 'dispatch')
@Controller('dispatch')
@UseGuards(JwtAuthGuard)
export class DispatchController {
  constructor(
    private readonly dispatch: DispatchService,
    private readonly access: DispatchAccessService,
    private readonly users: UsersService,
    private readonly schedule: RouteScheduleService,
  ) {}

  /** `?date=YYYY-MM-DD` shows the board for another day (default today). */
  @RequirePermission('dispatch')
  @Get('board')
  async board(
    @Query('date') date: string | undefined,
    @Req() req: AuthedRequest,
  ) {
    await this.access.require(req.user.role, 'view', 'view the dispatch board');
    if (date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new BadRequestException('date must be YYYY-MM-DD.');
    }
    const now = new Date();
    return this.dispatch.board(
      actorFactoryId(req.user),
      now,
      date ?? localDate(now),
    );
  }

  @RequirePermission('dispatch')
  @Get('alerts/missed-checkins')
  async missedCheckins(@Req() req: AuthedRequest) {
    await this.access.require(req.user.role, 'view', 'view dispatch alerts');
    return this.dispatch.missedCheckins(actorFactoryId(req.user));
  }

  @RequirePermission('dispatch')
  @Get('routes/:id/cover-candidates')
  async candidates(
    @Param('id', ParseIntPipe) routeId: number,
    @Req() req: AuthedRequest,
  ) {
    await this.access.require(req.user.role, 'edit', 'look for cover');
    return this.dispatch.candidates(routeId, actorFactoryId(req.user));
  }

  /** COL-02 helper: who handles a route on a date (cover wins). Needs only Collection view. */
  @RequirePermission('dispatch')
  @Get('routes/:id/agent')
  async agentForRoute(
    @Param('id', ParseIntPipe) routeId: number,
    @Query('date') date: string | undefined,
    @Req() req: AuthedRequest,
  ) {
    await this.access.require(
      req.user.role,
      'view',
      'view collections',
      'collection',
    );
    if (date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new BadRequestException('date must be YYYY-MM-DD.');
    }
    return (
      (await this.dispatch.agentForRoute(
        routeId,
        date ?? localDate(new Date()),
        actorFactoryId(req.user),
      )) ?? null
    );
  }

  /** COL-02: an estate's route + today's agent (cover-aware). `:id` is 'EST-0002' or a bare number. */
  @RequirePermission('dispatch', 'estateOwners', 'collection')
  @Get('estates/:id/route-agent')
  async routeAgentForEstate(
    @Param('id') id: string,
    @Query('date') date: string | undefined,
    @Req() req: AuthedRequest,
  ) {
    await this.access.require(
      req.user.role,
      'view',
      'view collections',
      'collection',
    );
    if (date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new BadRequestException('date must be YYYY-MM-DD.');
    }
    const estateId = /^\d+$/.test(id) ? Number(id) : parseEstateId(id);
    if (!Number.isInteger(estateId)) {
      throw new NotFoundException(`No estate “${id}”.`);
    }
    return this.dispatch.routeAgentForEstate(
      estateId,
      date ?? localDate(new Date()),
      actorFactoryId(req.user),
    );
  }

  @ServiceChecked(
    'dispatch key, edit vs approve per action (DispatchAccessService)',
  )
  @Post('agents/:id/absence')
  async markAbsent(
    @Param('id', ParseIntPipe) agentId: number,
    @Body() dto: MarkAbsentDto,
    @Req() req: AuthedRequest,
  ) {
    await this.access.require(req.user.role, 'edit', 'mark an agent absent');
    return this.dispatch.markAbsent(agentId, dto.reason, await this.actor(req));
  }

  @ServiceChecked(
    'dispatch key, edit vs approve per action (DispatchAccessService)',
  )
  @Delete('agents/:id/absence')
  async markAvailable(
    @Param('id', ParseIntPipe) agentId: number,
    @Req() req: AuthedRequest,
  ) {
    await this.access.require(req.user.role, 'edit', 'mark an agent available');
    return this.dispatch.markAvailable(agentId, await this.actor(req));
  }

  @ServiceChecked(
    'dispatch key, edit vs approve per action (DispatchAccessService)',
  )
  @Post('cover-requests')
  async createCover(
    @Body() dto: CreateCoverRequestDto,
    @Req() req: AuthedRequest,
  ) {
    await this.access.require(req.user.role, 'edit', 'send a cover request');
    return this.dispatch.createCoverRequest(dto, await this.actor(req));
  }

  @ServiceChecked(
    'today only: dispatch edit; from now on: routes edit (DispatchAccessService)',
  )
  @Post('routes/:id/reassign')
  async reassign(
    @Param('id', ParseIntPipe) routeId: number,
    @Body() dto: ReassignRouteDto,
    @Req() req: AuthedRequest,
  ) {
    // the route's permanent agent is a Routes decision (Routes-Addendum §7), wherever it is made
    if (dto.scope === 'permanent') {
      await this.access.require(
        req.user.role,
        'edit',
        'change the agent of a route',
        'routes',
      );
    } else {
      await this.access.require(req.user.role, 'edit', 'reassign a route');
    }
    return this.dispatch.reassign(routeId, dto, await this.actor(req));
  }

  /* ── Route schedule (Route-Schedule-Addendum §6) ──────────────── */

  @RequirePermission('dispatch')
  @Get('routes/:id/schedule')
  async routeSchedule(
    @Param('id', ParseIntPipe) routeId: number,
    @Req() req: AuthedRequest,
  ) {
    await this.access.require(req.user.role, 'view', 'view route schedules');
    await this.ownRoute(req, routeId);
    return this.schedule.view(routeId);
  }

  /** The weekly pattern is part of the route, so it needs `routes: edit` here as in Routes. */
  @ServiceChecked('routes key, edit (DispatchAccessService)')
  @Put('routes/:id/schedule/weekdays')
  async setWeekdays(
    @Param('id', ParseIntPipe) routeId: number,
    @Body() dto: SetWeekdaysDto,
    @Req() req: AuthedRequest,
  ) {
    await this.access.require(
      req.user.role,
      'edit',
      "change a route's collection days",
      'routes',
    );
    await this.ownRoute(req, routeId);
    return this.schedule.setWeekdays(
      routeId,
      dto.weekdays,
      await this.actor(req),
    );
  }

  @ServiceChecked(
    'dispatch key, edit vs approve per action (DispatchAccessService)',
  )
  @Post('routes/:id/schedule/overrides')
  async addOverride(
    @Param('id', ParseIntPipe) routeId: number,
    @Body() dto: ScheduleOverrideDto,
    @Req() req: AuthedRequest,
  ) {
    await this.access.require(
      req.user.role,
      'edit',
      'change a route collection date',
    );
    await this.ownRoute(req, routeId);
    return this.schedule.addOverride(routeId, dto, await this.actor(req));
  }

  @ServiceChecked(
    'dispatch key, edit vs approve per action (DispatchAccessService)',
  )
  @Post('routes/:id/schedule/move')
  async moveDate(
    @Param('id', ParseIntPipe) routeId: number,
    @Body() dto: MoveScheduleDateDto,
    @Req() req: AuthedRequest,
  ) {
    await this.access.require(
      req.user.role,
      'edit',
      'move a route collection date',
    );
    await this.ownRoute(req, routeId);
    return this.schedule.moveDate(routeId, dto, await this.actor(req));
  }

  @ServiceChecked(
    'dispatch key, edit vs approve per action (DispatchAccessService)',
  )
  @Delete('routes/:id/schedule/overrides/:overrideId')
  async removeOverride(
    @Param('id', ParseIntPipe) routeId: number,
    @Param('overrideId', ParseIntPipe) overrideId: number,
    @Req() req: AuthedRequest,
  ) {
    await this.access.require(
      req.user.role,
      'edit',
      'change a route collection date',
    );
    // the override must also be this route's (RouteScheduleService.removeOverride)
    await this.ownRoute(req, routeId);
    return this.schedule.removeOverride(
      routeId,
      overrideId,
      await this.actor(req),
    );
  }

  private async actor(req: AuthedRequest): Promise<DispatchActor> {
    const factoryId = actorFactoryId(req.user);
    const profile = await this.users.getProfile(Number(req.user.sub));
    return {
      name: profile?.name ?? 'Unknown',
      role: req.user.role,
      sub: Number(req.user.sub),
      factoryId,
    };
  }

  /** A schedule route's `:id` must be the caller's factory's route, else 404. */
  private async ownRoute(req: AuthedRequest, routeId: number): Promise<void> {
    await this.dispatch.requireRoute(routeId, actorFactoryId(req.user));
  }
}
