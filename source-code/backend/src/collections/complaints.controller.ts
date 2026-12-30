import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { Scope } from '../auth/factory-scope';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { RequirePermission, RequirePermissionLevel } from '../auth/permissions';
import { actorFactoryId } from '../auth/session-check';
import { UsersService } from '../users/users.service';
import type { Actor } from './collections.service';
import type {
  PublicComplaint,
  PublicComplaintRow,
  PublicWeightComplaint,
} from './complaint-map';
import { ComplaintsService } from './complaints.service';
import {
  ListComplaintsDto,
  RaiseComplaintDto,
  ResolveComplaintDto,
} from './dto/complaint.dto';

type AuthedRequest = Request & { user: JwtPayload & { factoryId?: number } };

/**
 * Complaints (#208) on the Collections page. Weight complaints use the Collections permissions and
 * fertilizer complaints the Fertilizer ones: view to read, edit to acknowledge (and, for weight, to
 * raise), approve to resolve. The routes take either key; the service checks the complaint's own
 * module, and a kind the caller can't view is 404. Registered before CollectionsController, so
 * `/collections/complaints` is never read as a delivery id.
 */
@Scope('factory', 'collections')
@Controller('collections')
@UseGuards(JwtAuthGuard)
export class ComplaintsController {
  constructor(
    private readonly complaints: ComplaintsService,
    private readonly usersService: UsersService,
  ) {}

  @RequirePermission('collection', 'fertilizer')
  @Get('complaints')
  async list(
    @Query() q: ListComplaintsDto,
    @Req() req: AuthedRequest,
  ): Promise<PublicComplaintRow[]> {
    return this.complaints.list(q, await this.actor(req));
  }

  @RequirePermission('collection', 'fertilizer')
  @Get('complaints/:complaintId')
  async findOne(
    @Param('complaintId') id: string,
    @Req() req: AuthedRequest,
  ): Promise<PublicComplaint> {
    return this.complaints.detail(id, await this.actor(req));
  }

  @RequirePermissionLevel('edit', 'collection', 'fertilizer')
  @Post('complaints/:complaintId/acknowledge')
  async acknowledge(
    @Param('complaintId') id: string,
    @Req() req: AuthedRequest,
  ): Promise<PublicComplaint> {
    return this.complaints.acknowledge(id, await this.actor(req));
  }

  @RequirePermissionLevel('approve', 'collection', 'fertilizer')
  @Post('complaints/:complaintId/resolve')
  async resolve(
    @Param('complaintId') id: string,
    @Body() dto: ResolveComplaintDto,
    @Req() req: AuthedRequest,
  ): Promise<PublicComplaint> {
    return this.complaints.resolve(id, dto.note, await this.actor(req));
  }

  /** A weight complaint on one delivery; an open one is returned instead of a second. */
  @RequirePermissionLevel('edit', 'collection')
  @Post(':id/complaints')
  async raise(
    @Param('id') id: string,
    @Body() dto: RaiseComplaintDto,
    @Req() req: AuthedRequest,
  ): Promise<{ created: boolean; complaint: PublicWeightComplaint }> {
    return this.complaints.raise(id, dto.description, await this.actor(req));
  }

  private async actor(req: AuthedRequest): Promise<Actor> {
    const factoryId = actorFactoryId(req.user);
    const profile = await this.usersService.getProfile(Number(req.user.sub));
    return {
      name: profile?.name ?? 'Unknown',
      role: req.user.role,
      sub: Number(req.user.sub),
      factoryId,
    };
  }
}
