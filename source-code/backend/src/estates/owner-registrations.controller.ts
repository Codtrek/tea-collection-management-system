import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { RequirePermissionLevel } from '../auth/permissions';
import { UsersService } from '../users/users.service';
import {
  CorrectRegistrationDto,
  RegistrationListQueryDto,
  RegistrationReasonDto,
} from './dto/owner-registration.dto';
import type { Actor } from './estates.service';
import {
  OwnerRegistrationsService,
  type PublicRegistration,
} from './owner-registrations.service';

type AuthedRequest = Request & { user: JwtPayload };

/**
 * The Officer queue for estate owners who signed up in the app (Users-Roles-Addendum §12).
 * Its own path, so `/estates/:id` never swallows it. Estate Owners: Edit to see, verify, reject
 * and correct; Approve to release a rejected login's phone & NIC.
 */
@UseGuards(JwtAuthGuard)
@Controller('estate-registrations')
export class OwnerRegistrationsController {
  constructor(
    private readonly registrations: OwnerRegistrationsService,
    private readonly users: UsersService,
  ) {}

  @RequirePermissionLevel('edit', 'estateOwners')
  @Get()
  list(@Query() q: RegistrationListQueryDto): Promise<PublicRegistration[]> {
    return this.registrations.list(q.status ?? 'pending');
  }

  @RequirePermissionLevel('edit', 'estateOwners')
  @Post(':id/verify')
  async verify(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: AuthedRequest,
  ): Promise<PublicRegistration> {
    return this.registrations.verify(id, await this.actor(req));
  }

  @RequirePermissionLevel('edit', 'estateOwners')
  @Post(':id/reject')
  async reject(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RegistrationReasonDto,
    @Req() req: AuthedRequest,
  ): Promise<PublicRegistration> {
    return this.registrations.reject(id, dto.reason, await this.actor(req));
  }

  @RequirePermissionLevel('edit', 'estateOwners')
  @Patch(':id')
  async correct(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CorrectRegistrationDto,
    @Req() req: AuthedRequest,
  ): Promise<PublicRegistration> {
    return this.registrations.correct(id, dto, await this.actor(req));
  }

  @RequirePermissionLevel('approve', 'estateOwners')
  @Post(':id/release')
  async release(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RegistrationReasonDto,
    @Req() req: AuthedRequest,
  ): Promise<PublicRegistration> {
    return this.registrations.release(id, dto.reason, await this.actor(req));
  }

  private async actor(req: AuthedRequest): Promise<Actor> {
    const profile = await this.users.getProfile(Number(req.user.sub));
    return {
      name: profile?.name ?? 'Unknown',
      role: req.user.role,
      sub: Number(req.user.sub),
    };
  }
}
