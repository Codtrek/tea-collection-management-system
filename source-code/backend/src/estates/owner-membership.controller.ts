import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { ExtractJwt } from 'passport-jwt';
import { AuthService } from '../auth/auth.service';
import { RequestMembershipDto } from './dto/membership.dto';
import { EstateMembershipService } from './estate-membership.service';
import { FactoryDirectoryService } from './factory-directory.service';
import { OwnerInboxService } from './owner-inbox.service';
import { Scope } from '../auth/factory-scope';

/**
 * The owner app's side of Multi-Factory-Addendum §3–§4: the factory directory, "Request to join"
 * per estate, each link's status, and the decisions in "Factory updates". Estate owners only
 * (`requireEstateOwner`), except the notification inbox, which estate managers read too; each
 * user only ever reaches their own estates and notifications.
 */
@Scope('owner')
@Controller('mobile')
export class OwnerMembershipController {
  constructor(
    private readonly auth: AuthService,
    private readonly memberships: EstateMembershipService,
    private readonly directory: FactoryDirectoryService,
    private readonly inbox: OwnerInboxService,
  ) {}

  private ownerId(req: Request) {
    return this.auth.requireEstateOwner(
      ExtractJwt.fromAuthHeaderAsBearerToken()(req),
    );
  }

  @Get('factories')
  async factories(@Req() req: Request) {
    await this.ownerId(req);
    return this.directory.list();
  }

  @Get('memberships')
  async myMemberships(@Req() req: Request) {
    return this.memberships.listForOwner(await this.ownerId(req));
  }

  @Post('estates/:estateId/memberships')
  async request(
    @Req() req: Request,
    @Param('estateId', ParseIntPipe) estateId: number,
    @Body() dto: RequestMembershipDto,
  ) {
    return this.memberships.request(
      await this.ownerId(req),
      estateId,
      Number(dto.factoryId),
    );
  }

  /** Owners and estate managers (#220: a manager hears when a report is returned or reviewed). */
  @Get('notifications')
  async notifications(@Req() req: Request) {
    return this.inbox.list(await this.estateUserId(req));
  }

  @Patch('notifications/:id/read')
  async markRead(@Req() req: Request, @Param('id', ParseIntPipe) id: number) {
    return this.inbox.markRead(await this.estateUserId(req), id);
  }

  /** The signed-in owner or manager; the inbox reads only their own rows. */
  private async estateUserId(req: Request): Promise<number> {
    const { userId } = await this.auth.requireEstateSession(
      ExtractJwt.fromAuthHeaderAsBearerToken()(req),
    );
    return userId;
  }
}
