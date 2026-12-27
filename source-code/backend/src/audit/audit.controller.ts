import {
  Controller,
  ForbiddenException,
  Get,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { PortalPrincipal } from '../auth/jwt-payload.interface';
import { AuditService } from './audit.service';
import type { PublicAuditEntry } from './audit-map';
import { RequirePermission } from '../auth/permissions';
import { Scope } from '../auth/factory-scope';
import { actorFactoryId } from '../auth/session-check';

type AuthedRequest = Request & { user: PortalPrincipal };

/**
 * ADM-04 — read-only audit trail. Administrator-only (the portal already wraps
 * `AuditLogsPage` in `AdminGuard`); the role check here mirrors that so the
 * endpoint can't be read directly by an Officer/Manager.
 */
@Scope('factory', 'insight')
@Controller('audit')
@UseGuards(JwtAuthGuard)
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  @RequirePermission('administration')
  @Get()
  list(
    @Req() req: AuthedRequest,
    @Query('module') module?: string,
    @Query('user') user?: string,
    @Query('search') search?: string,
  ): Promise<PublicAuditEntry[]> {
    if (req.user.role !== 'Administrator') {
      throw new ForbiddenException(
        'Only an Administrator can view audit logs.',
      );
    }
    return this.auditService.list({
      factoryId: actorFactoryId(req.user),
      module,
      user,
      search,
    });
  }
}
