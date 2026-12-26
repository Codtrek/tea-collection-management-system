import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { PortalPrincipal } from '../auth/jwt-payload.interface';
import { RequirePermission, RequirePermissionLevel } from '../auth/permissions';
import { UsersService } from '../users/users.service';
import {
  ApproveMembershipDto,
  MembershipReasonDto,
} from './dto/membership.dto';
import type { MembershipStatus } from './estate-membership.entity';
import {
  type ApprovalOptions,
  EstateMembershipService,
  type MembershipActor,
  type MembershipRequestDetail,
  type MembershipRequestRow,
} from './estate-membership.service';
import { Scope } from '../auth/factory-scope';

type AuthedRequest = Request & { user: PortalPrincipal };

const STATUSES: MembershipStatus[] = [
  'pending',
  'approved',
  'rejected',
  'left',
  'suspended',
];

/**
 * The portal's "Membership requests" queue (Multi-Factory-Addendum §4). Officer or Manager decide
 * (`estateMemberships: approve`); the Administrator views (capped: a separated duty). Every query
 * is filtered by the caller's own factory, resolved on the server for each request.
 */
@Scope('factory', 'memberships')
@Controller('estate-memberships')
@UseGuards(JwtAuthGuard)
export class MembershipController {
  constructor(
    private readonly memberships: EstateMembershipService,
    private readonly usersService: UsersService,
  ) {}

  @RequirePermission('estateMemberships')
  @Get()
  async list(
    @Req() req: AuthedRequest,
    @Query('status') status?: string,
  ): Promise<MembershipRequestRow[]> {
    if (status && !STATUSES.includes(status as MembershipStatus)) {
      throw new BadRequestException(`Unknown status "${status}".`);
    }
    return this.memberships.queue(
      await this.actor(req),
      status as MembershipStatus | undefined,
    );
  }

  @RequirePermissionLevel('approve', 'estateMemberships')
  @Get('approval-options')
  async approvalOptions(@Req() req: AuthedRequest): Promise<ApprovalOptions> {
    return this.memberships.approvalOptions(await this.actor(req));
  }

  @RequirePermission('estateMemberships')
  @Get(':id')
  async detail(
    @Req() req: AuthedRequest,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<MembershipRequestDetail> {
    return this.memberships.detail(await this.actor(req), id);
  }

  @RequirePermissionLevel('approve', 'estateMemberships')
  @Post(':id/approve')
  async approve(
    @Req() req: AuthedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ApproveMembershipDto,
  ): Promise<MembershipRequestRow> {
    return this.memberships.approve(await this.actor(req), id, {
      routeId: Number(dto.routeId),
      supplierNo: dto.supplierNo,
      payoutMethod: dto.payoutMethod,
    });
  }

  @RequirePermissionLevel('approve', 'estateMemberships')
  @Post(':id/reject')
  async reject(
    @Req() req: AuthedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: MembershipReasonDto,
  ): Promise<MembershipRequestRow> {
    return this.memberships.reject(await this.actor(req), id, dto.reason);
  }

  @RequirePermissionLevel('approve', 'estateMemberships')
  @Post(':id/allow-early-request')
  async allowEarly(
    @Req() req: AuthedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: MembershipReasonDto,
  ): Promise<MembershipRequestRow> {
    return this.memberships.allowEarlyRequest(
      await this.actor(req),
      id,
      dto.reason,
    );
  }

  private async actor(req: AuthedRequest): Promise<MembershipActor> {
    const sub = Number(req.user.sub);
    const profile = await this.usersService.getProfile(sub);
    return {
      name: profile?.name ?? 'Unknown',
      role: req.user.role,
      sub,
      factoryId: req.user.factoryId,
    };
  }
}
