import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { PortalPrincipal } from '../auth/jwt-payload.interface';
import { actorFactoryId } from '../auth/session-check';
import { PortalOnly } from '../auth/permissions';
import type { SearchResponse } from './search-rules';
import { SearchService } from './search.service';
import { Scope } from '../auth/factory-scope';

@UseGuards(JwtAuthGuard)
@Scope('factory', 'insight')
@Controller('search')
export class SearchController {
  constructor(private readonly search: SearchService) {}

  /**
   * The header's global search. Any signed-in portal user may search; each result group is shown
   * only when the caller's role can view that module (filtered in SearchService, per group), and
   * finds only the caller's factory's records.
   */
  @PortalOnly()
  @Get()
  find(
    @Req() req: Request & { user: PortalPrincipal },
    @Query('q') q?: string,
  ): Promise<SearchResponse> {
    return this.search.search(req.user.role, q, actorFactoryId(req.user));
  }
}
