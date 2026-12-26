import {
  Controller,
  Get,
  HttpCode,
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
import { PortalOnly } from '../auth/permissions';
import { actorFactoryId } from '../auth/session-check';
import { type InboxOwner, InboxService } from './inbox.service';
import { Scope } from '../auth/factory-scope';

type AuthedRequest = Request & { user: PortalPrincipal };

const ownerOf = (req: AuthedRequest): InboxOwner => ({
  userId: Number(req.user.sub),
  factoryId: actorFactoryId(req.user),
});

/**
 * The signed-in portal user's own inbox. Every portal user has one, so no matrix key; the
 * user and factory come from the session check, never from the request. These reads are
 * ordinary requests: like every request but POST /auth/activity, they never extend the idle
 * session, so the bell's 60-second refresh can't keep an unattended portal signed in.
 */
@Scope('factory', 'insight')
@Controller('notifications')
@UseGuards(JwtAuthGuard)
export class InboxController {
  constructor(private readonly inbox: InboxService) {}

  @PortalOnly()
  @Get()
  list(
    @Req() req: AuthedRequest,
    @Query('unread') unread?: string,
    @Query('page') page?: string,
  ) {
    return this.inbox.list(ownerOf(req), {
      unreadOnly: unread === 'true' || unread === '1',
      page: page ? Number(page) || 1 : 1,
    });
  }

  @PortalOnly()
  @Get('unread-count')
  async unreadCount(@Req() req: AuthedRequest) {
    return { unread: await this.inbox.unreadCount(ownerOf(req)) };
  }

  @PortalOnly()
  @Post('read-all')
  @HttpCode(200)
  readAll(@Req() req: AuthedRequest) {
    return this.inbox.markAllRead(ownerOf(req));
  }

  @PortalOnly()
  @Post(':id/read')
  @HttpCode(200)
  read(@Req() req: AuthedRequest, @Param('id', ParseIntPipe) id: number) {
    return this.inbox.markRead(ownerOf(req), id);
  }
}
