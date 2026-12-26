import {
  BadRequestException,
  Body,
  Controller,
  Delete,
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
import type { PublicAuditEntry } from '../audit/audit-map';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { PortalPrincipal } from '../auth/jwt-payload.interface';
import { RequirePermission, RequirePermissionLevel } from '../auth/permissions';
import { DispatchAccessService } from '../dispatch/dispatch-access.service';
import { parseEmployeeId } from '../employees/employee-map';
import { UsersService } from '../users/users.service';
import {
  CreateRouteDto,
  PageQuery,
  RouteAgentDto,
  RouteListQuery,
  RouteReasonDto,
  RouteStopsDto,
  UpdateRouteDto,
} from './dto/routes.dto';
import {
  type MapEstate,
  type RouteMap,
  RouteMapService,
} from './route-map.service';
import {
  type MovePreview,
  type PendingStopChange,
  type RoutesActor,
  type StopChangeResult,
  RouteStopChangeService,
} from './route-stop-change.service';
import {
  type AgentRoutes,
  type PublicRouteDetail,
  type PublicRouteRow,
  type RouteEditorAgent,
  RoutesService,
} from './routes.service';
import { Scope } from '../auth/factory-scope';

type AuthedRequest = Request & { user: PortalPrincipal };

async function actorOf(
  users: UsersService,
  req: AuthedRequest,
): Promise<RoutesActor> {
  const sub = Number(req.user.sub);
  const profile = await users.getProfile(sub);
  return {
    name: profile?.name ?? 'Unknown',
    role: req.user.role,
    sub,
    factoryId: req.user.factoryId,
  };
}

/**
 * Routes-Addendum: the factory's own collection routes. `routes: view` reads (Officer, Manager,
 * Administrator by default); `routes: edit` changes (Manager and Administrator). Every call is
 * scoped to the caller's factory on the server.
 */
@Scope('factory', 'routes')
@Controller('routes')
@UseGuards(JwtAuthGuard)
export class RoutesController {
  constructor(
    private readonly routes: RoutesService,
    private readonly stops: RouteStopChangeService,
    private readonly map: RouteMapService,
    private readonly users: UsersService,
  ) {}

  @RequirePermission('routes')
  @Get()
  async list(
    @Req() req: AuthedRequest,
    @Query() q: RouteListQuery,
  ): Promise<PublicRouteRow[]> {
    return this.routes.list(await actorOf(this.users, req), q);
  }

  @RequirePermission('routes')
  @Get('unassigned-estates')
  async unassigned(@Req() req: AuthedRequest): Promise<MapEstate[]> {
    return this.map.unassigned(await actorOf(this.users, req));
  }

  /** The code the New route form prefills: the factory's next free "R<n>". Read-only. */
  @RequirePermissionLevel('edit', 'routes')
  @Get('next-code')
  async nextCode(@Req() req: AuthedRequest): Promise<{ code: string }> {
    return this.routes.nextCode(await actorOf(this.users, req));
  }

  /** The editor's agent picker (needs routes: view, not dispatch access). */
  @RequirePermission('routes')
  @Get('agents')
  async agents(@Req() req: AuthedRequest): Promise<RouteEditorAgent[]> {
    return this.routes.agents(await actorOf(this.users, req));
  }

  @RequirePermission('routes')
  @Get(':id')
  async detail(
    @Req() req: AuthedRequest,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<PublicRouteDetail> {
    return this.routes.detail(await actorOf(this.users, req), id);
  }

  @RequirePermission('routes')
  @Get(':id/map')
  async mapData(
    @Req() req: AuthedRequest,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<RouteMap> {
    return this.map.mapData(await actorOf(this.users, req), id);
  }

  /** Read-only: what would follow these estates if they moved here (the move confirmation). */
  @RequirePermission('routes')
  @Get(':id/move-preview')
  async movePreview(
    @Req() req: AuthedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Query('estateIds') estateIds?: string,
  ): Promise<MovePreview> {
    const ids = (estateIds ?? '')
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
    if (
      ids.length === 0 ||
      ids.length > 100 ||
      ids.some((x) => !/^\d+$/.test(x))
    ) {
      throw new BadRequestException(
        'estateIds is a comma-separated list of 1–100 estate ids.',
      );
    }
    return this.stops.previewMoves(
      await actorOf(this.users, req),
      id,
      ids.map(Number),
    );
  }

  @RequirePermission('routes')
  @Get(':id/changes')
  async changes(
    @Req() req: AuthedRequest,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<PublicAuditEntry[]> {
    return this.routes.changes(await actorOf(this.users, req), id);
  }

  @RequirePermission('routes')
  @Get(':id/pending-change')
  async pending(
    @Req() req: AuthedRequest,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<PendingStopChange | null> {
    return this.stops.pendingFor(await actorOf(this.users, req), id);
  }

  @RequirePermissionLevel('edit', 'routes')
  @Post()
  async create(
    @Req() req: AuthedRequest,
    @Body() dto: CreateRouteDto,
  ): Promise<PublicRouteDetail> {
    return this.routes.create(await actorOf(this.users, req), dto);
  }

  @RequirePermissionLevel('edit', 'routes')
  @Patch(':id')
  async update(
    @Req() req: AuthedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateRouteDto,
  ): Promise<PublicRouteDetail> {
    return this.routes.update(await actorOf(this.users, req), id, dto);
  }

  @RequirePermissionLevel('edit', 'routes')
  @Put(':id/stops')
  async setStops(
    @Req() req: AuthedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RouteStopsDto,
  ): Promise<StopChangeResult> {
    return this.stops.setStops(await actorOf(this.users, req), id, dto);
  }

  @RequirePermissionLevel('edit', 'routes')
  @Delete(':id/pending-change')
  async cancelPending(
    @Req() req: AuthedRequest,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<{ ok: true }> {
    await this.stops.cancelPending(await actorOf(this.users, req), id);
    return { ok: true };
  }

  @RequirePermissionLevel('edit', 'routes')
  @Put(':id/agent')
  async assignAgent(
    @Req() req: AuthedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RouteAgentDto,
  ): Promise<PublicRouteDetail> {
    return this.routes.assignAgent(await actorOf(this.users, req), id, {
      agentId: Number(dto.agentId),
      reason: dto.reason,
    });
  }

  @RequirePermissionLevel('edit', 'routes')
  @Post(':id/agent/remove')
  async unassignAgent(
    @Req() req: AuthedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RouteReasonDto,
  ): Promise<PublicRouteDetail> {
    return this.routes.unassignAgent(
      await actorOf(this.users, req),
      id,
      dto.reason,
    );
  }

  @RequirePermissionLevel('edit', 'routes')
  @Post(':id/archive')
  async archive(
    @Req() req: AuthedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RouteReasonDto,
  ): Promise<PublicRouteDetail> {
    return this.routes.archive(await actorOf(this.users, req), id, dto.reason);
  }

  @RequirePermissionLevel('edit', 'routes')
  @Post(':id/restore')
  async restore(
    @Req() req: AuthedRequest,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<PublicRouteDetail> {
    return this.routes.restore(await actorOf(this.users, req), id);
  }
}

/**
 * The employee profile's "Routes" tab and "Current routes" card: needs `employees: view` (the
 * matrix label) AND `routes: view` (checked here, from the same matrix).
 */
@Scope('factory', 'routes')
@Controller('employees')
@UseGuards(JwtAuthGuard)
export class EmployeeRoutesController {
  constructor(
    private readonly routes: RoutesService,
    private readonly access: DispatchAccessService,
    private readonly users: UsersService,
  ) {}

  @RequirePermission('employees')
  @Get(':id/route-assignments')
  async routeAssignments(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Query() q: PageQuery,
  ): Promise<AgentRoutes> {
    await this.access.require(
      req.user.role,
      'view',
      'see route assignments',
      'routes',
    );
    const employeeId = parseEmployeeId(id);
    if (!Number.isInteger(employeeId) || employeeId <= 0) {
      throw new NotFoundException(`No employee "${id}".`);
    }
    const out = await this.routes.agentRoutes(
      await actorOf(this.users, req),
      employeeId,
      q,
    );
    if (!out) {
      throw new NotFoundException(`${id} is not a tea collecting agent.`);
    }
    return out;
  }
}
