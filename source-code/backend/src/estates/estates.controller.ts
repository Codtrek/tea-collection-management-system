import {
  Body,
  Controller,
  NotFoundException,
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
import type { PublicCollection } from '../collections/collection-map';
import { UsersService } from '../users/users.service';
import type {
  PublicAdvance,
  PublicEstate,
  PublicSettlement,
} from './estate-map';
import { CreateEstateDto } from './dto/create-estate.dto';
import type { EstateAdvanceRecoveryStatus } from './estate-advance-balance';
import type { EstateAdvanceListResult } from './estate-advance-view';
import {
  type EstateAdvanceContext,
  type EstateAdvanceDetail,
  EstateAdvanceViewService,
} from './estate-advance-view.service';
import {
  EstateAdvancePlanService,
  type PublicEstateReschedule,
} from './estate-advance-plan.service';
import {
  DecideRescheduleDto,
  EstateRepaymentDto,
  RescheduleAdvanceDto,
} from './dto/estate-advance-change.dto';
import { IssueAdvanceDto } from './dto/issue-advance.dto';
import {
  ExcludeDeliveryDto,
  PrepareSettlementsDto,
  ProcessSettlementsDto,
} from './dto/process-settlements.dto';
import {
  SettlementGeneratorService,
  type SettlementRun,
} from './settlement-generator.service';
import type { RunTotals } from './settlement-generator';
import { labelToKey } from '../reports/reports-map';
import {
  parseLimitAmount,
  type AdvanceLimitVerdict,
  type SelfIssueCheck,
} from '../advances/advance-limits';
import { UpdateEstateDto } from './dto/update-estate.dto';
import type {
  EstateAnalytics,
  EstateDirectoryRow,
  EstateFertilizerRecord,
  EstateLifetimeMetrics,
  PaginatedResult,
  TimelinePage,
} from './estate-lifetime-map';
import { EstateLifetimeService } from './estate-lifetime.service';
import { type Actor, EstatesService } from './estates.service';
import { EstateMembershipService } from './estate-membership.service';
import { parseEstateId } from './estate-map';
import { TransportStatusService } from './transport-status.service';
import type { TransportStatus } from '../admin/transport-rules';
import {
  ALL_PERIODS,
  type SettlementListResult,
  type SettlementSort,
} from './settlement-view';
import {
  type SettlementDetail,
  SettlementViewService,
  type UnsettledOwner,
} from './settlement-view.service';
import { RequirePermission, RequirePermissionLevel } from '../auth/permissions';
import { actorFactoryId } from '../auth/session-check';
import { DispatchSettingsService } from '../dispatch/dispatch-settings.service';
import { Scope } from '../auth/factory-scope';

type AuthedRequest = Request & { user: PortalPrincipal };

const SETTLEMENT_SORTS: readonly string[] = [
  'period',
  'estate',
  'gross',
  'deductions',
  'net',
];

const ESTATE_ADVANCE_STATUSES: EstateAdvanceRecoveryStatus[] = [
  'Pending deduction',
  'Recovering',
  'Deducted',
];

/** `GET /estates/:id/advance-limit` — what the issue form shows under the amount. */
export interface EstateAdvanceLimit {
  limit: AdvanceLimitVerdict;
  selfIssue: SelfIssueCheck;
}

@Scope('factory', 'estates-core')
@Controller('estates')
@UseGuards(JwtAuthGuard)
export class EstatesController {
  constructor(
    private readonly estatesService: EstatesService,
    private readonly lifetimeService: EstateLifetimeService,
    private readonly settlementView: SettlementViewService,
    private readonly advanceView: EstateAdvanceViewService,
    private readonly advancePlans: EstateAdvancePlanService,
    private readonly usersService: UsersService,
    private readonly transport: TransportStatusService,
    private readonly generator: SettlementGeneratorService,
    private readonly memberships: EstateMembershipService,
    private readonly dispatchSettings: DispatchSettingsService,
  ) {}

  // Static segments (advances/settlements) are registered before the `:id`
  // catch-all so they don't get swallowed by it.

  /**
   * EST-05 (Estate-Owner-Advances-Addendum §3) — filtered + paged; `from`/`to` are the date
   * issued, but advances still pending deduction always show. `summary` covers the range only.
   */
  @RequirePermission('estateAdvances')
  @Scope('factory', 'money')
  @Get('advances')
  listAdvances(
    @Req() req: AuthedRequest,
    @Query('search') search?: string,
    @Query('routeId') routeId?: string,
    @Query('status') status?: string,
    @Query('issuedBy') issuedBy?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ): Promise<EstateAdvanceListResult> {
    const day = (d?: string) =>
      d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : undefined;
    return this.advanceView.list(
      {
        search,
        routeId: routeId ? Number(routeId) : undefined,
        status: ESTATE_ADVANCE_STATUSES.includes(
          status as EstateAdvanceRecoveryStatus,
        )
          ? (status as EstateAdvanceRecoveryStatus)
          : undefined,
        issuedBy: issuedBy || undefined,
        from: day(from),
        to: day(to),
        page: page ? Number(page) : undefined,
        pageSize: limit !== undefined ? Number(limit) : undefined,
      },
      actorFactoryId(req.user),
    );
  }

  /** One advance: its deduction schedule and which settlement recovered each part. */
  @RequirePermission('estateAdvances')
  @Scope('factory', 'money')
  @Get('advances/:aid')
  advanceDetail(
    @Param('aid') aid: string,
    @Req() req: AuthedRequest,
  ): Promise<EstateAdvanceDetail> {
    return this.advanceView.detail(aid, actorFactoryId(req.user));
  }

  /** §4 — ask to change the plan; someone else approves. Processed periods never change. */
  @RequirePermissionLevel('edit', 'estateAdvances')
  @Scope('factory', 'money')
  @Post('advances/:aid/reschedules')
  async requestReschedule(
    @Param('aid') aid: string,
    @Body() dto: RescheduleAdvanceDto,
    @Req() req: AuthedRequest,
  ): Promise<PublicEstateReschedule> {
    return this.advancePlans.requestReschedule(
      aid,
      dto,
      await this.resolveActor(req),
    );
  }

  @RequirePermissionLevel('approve', 'estateAdvances')
  @Scope('factory', 'money')
  @Patch('advances/:aid/reschedules/:rid')
  async decideReschedule(
    @Param('aid') aid: string,
    @Param('rid', ParseIntPipe) rid: number,
    @Body() dto: DecideRescheduleDto,
    @Req() req: AuthedRequest,
  ): Promise<PublicEstateReschedule> {
    return this.advancePlans.decideReschedule(
      aid,
      rid,
      dto,
      await this.resolveActor(req),
    );
  }

  /** §4 — an early repayment in cash or by bank transfer. */
  @RequirePermissionLevel('edit', 'estateAdvances')
  @Scope('factory', 'money')
  @Post('advances/:aid/repayments')
  async recordRepayment(
    @Param('aid') aid: string,
    @Body() dto: EstateRepaymentDto,
    @Req() req: AuthedRequest,
  ): Promise<{ remaining: number }> {
    return this.advancePlans.recordRepayment(
      aid,
      dto,
      await this.resolveActor(req),
    );
  }

  @RequirePermissionLevel('edit', 'estateAdvances')
  @Scope('factory', 'money')
  @Post('advances')
  async issueAdvance(
    @Body() dto: IssueAdvanceDto,
    @Req() req: AuthedRequest,
  ): Promise<PublicAdvance> {
    return this.estatesService.issueAdvance(dto, await this.resolveActor(req));
  }

  /**
   * EST-07 period view (Settlement-Period-View-Addendum) — `month` is 'YYYY-MM' or 'all'
   * (default: all). Filtered, sorted and paged here; `summary` is always the whole period.
   * `limit=0` returns every filtered row (the CSV export).
   */
  @RequirePermission('estateOwners')
  @Scope('factory', 'money')
  @Get('settlements')
  listSettlements(
    @Req() req: AuthedRequest,
    @Query('month') month?: string,
    @Query('search') search?: string,
    @Query('routeId') routeId?: string,
    @Query('status') status?: string,
    @Query('method') method?: string,
    @Query('nonPositive') nonPositive?: string,
    @Query('noBank') noBank?: string,
    @Query('sort') sort?: string,
    @Query('dir') dir?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ): Promise<SettlementListResult> {
    return this.settlementView.list(
      {
        month:
          month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : ALL_PERIODS,
        search,
        routeId: routeId ? Number(routeId) : undefined,
        status:
          status === 'Pending' || status === 'Processed' || status === 'Legacy'
            ? status
            : undefined,
        method: method === 'bank' || method === 'cash' ? method : undefined,
        nonPositive: nonPositive === 'true' || nonPositive === '1',
        noBank: noBank === 'true' || noBank === '1',
        sort: SETTLEMENT_SORTS.includes(sort as SettlementSort)
          ? (sort as SettlementSort)
          : undefined,
        dir: dir === 'asc' || dir === 'desc' ? dir : undefined,
        page: page ? Number(page) : undefined,
        limit: limit !== undefined ? Number(limit) : undefined,
      },
      actorFactoryId(req.user),
    );
  }

  /** "Owners not yet settled" — active owners who delivered in `month` with no settlement row. */
  @RequirePermission('estateOwners')
  @Scope('factory', 'money')
  @Get('settlements/unsettled')
  unsettledOwners(
    @Query('month') month: string,
    @Req() req: AuthedRequest,
  ): Promise<UnsettledOwner[]> {
    return this.settlementView.unsettled(month, actorFactoryId(req.user));
  }

  /** Whether transport can be charged for a settlement period (Administration-Addendum §4). */
  @RequirePermission('estateOwners')
  @Scope('factory', 'money')
  @Get('settlements/transport-status')
  transportStatus(
    @Query('period') period: string | undefined,
    @Req() req: AuthedRequest,
  ): Promise<TransportStatus> {
    return this.transport.forPeriod(period ?? '', actorFactoryId(req.user));
  }

  /**
   * Settlement generator (Settlement-Addendum) — the month's run: every estate's calculation
   * (drafts recalculate until processed), what blocks or excludes it, and the totals a Process
   * run would take. Read-only.
   */
  @RequirePermission('estateOwners')
  @Scope('factory', 'money')
  @Get('settlements/run')
  settlementRun(
    @Query('month') month: string,
    @Req() req: AuthedRequest,
  ): Promise<SettlementRun> {
    return this.generator.run(month, actorFactoryId(req.user));
  }

  /** "Prepare settlements for <month>": create or recalculate the drafts. */
  @RequirePermissionLevel('edit', 'estateOwners')
  @Scope('factory', 'money')
  @Post('settlements/prepare')
  async prepareSettlements(
    @Body() dto: PrepareSettlementsDto,
    @Req() req: AuthedRequest,
  ): Promise<SettlementRun> {
    return this.generator.prepare(await this.resolveActor(req), dto.month);
  }

  /** A Manager leaves an ungraded delivery out of a month, with a reason (it rolls on). */
  @RequirePermissionLevel('approve', 'gradingApproval')
  @Scope('factory', 'money')
  @Post('settlements/deliveries/:deliveryId/exclude')
  async excludeDelivery(
    @Param('deliveryId') deliveryId: string,
    @Body() dto: ExcludeDeliveryDto,
    @Req() req: AuthedRequest,
  ): Promise<SettlementRun> {
    return this.generator.exclude(
      await this.resolveActor(req),
      deliveryId,
      dto.month,
      dto.reason,
    );
  }

  /** One settlement: deliveries + grade lines, each deduction line, net. */
  @RequirePermission('estateOwners')
  @Scope('factory', 'money')
  @Get('settlements/:sid')
  settlementDetail(
    @Param('sid') sid: string,
    @Req() req: AuthedRequest,
  ): Promise<SettlementDetail> {
    return this.settlementView.detail(sid, actorFactoryId(req.user));
  }

  /**
   * EST-01 amended — the roster-wide directory (registered before the `:id`
   * catch-all for the same reason `advances`/`settlements` are). Distinct
   * from `GET /estates` below: that one stays a lightweight id+name lookup
   * for the four other screens that use it; this one does real aggregation.
   */
  @RequirePermission(
    'estateOwners',
    'estateAdvances',
    'collection',
    'dispatch',
    'fertilizer',
  )
  @Get('directory')
  async directory(@Req() req: AuthedRequest): Promise<EstateDirectoryRow[]> {
    const linked = await this.linkedEstates(req);
    const rows = await this.lifetimeService.directory(actorFactoryId(req.user));
    return rows.filter((r) => linked.has(parseEstateId(r.id)));
  }

  /** Processes the month's ready drafts in one run — freezing each calculation. */
  @RequirePermissionLevel('approve', 'estateOwners')
  @Scope('factory', 'money')
  @Post('settlements/process')
  async processSettlements(
    @Body() dto: ProcessSettlementsDto,
    @Req() req: AuthedRequest,
  ): Promise<{ processed: string[]; totals: RunTotals }> {
    return this.generator.process(
      await this.resolveActor(req),
      dto.month ?? labelToKey(dto.period ?? ''),
      dto.expectedNet,
    );
  }

  @RequirePermission(
    'estateOwners',
    'estateAdvances',
    'collection',
    'dispatch',
    'fertilizer',
  )
  @Get()
  async findAll(@Req() req: AuthedRequest): Promise<PublicEstate[]> {
    const linked = await this.linkedEstates(req);
    const estates = await this.estatesService.findAll(actorFactoryId(req.user));
    return estates.filter((e) => linked.has(parseEstateId(e.id)));
  }

  @RequirePermissionLevel('approve', 'estateOwners')
  @Post()
  async create(
    @Body() dto: CreateEstateDto,
    @Req() req: AuthedRequest,
  ): Promise<PublicEstate> {
    return this.estatesService.create(dto, await this.resolveActor(req));
  }

  /**
   * Where the estate form's map opens when the estate has no pin: the factory's location from
   * Factory Setup (null when none is set). Registered before `:id`.
   */
  @RequirePermission('estateOwners')
  @Scope('factory', 'settings')
  @Get('map-centre')
  async mapCentre(
    @Req() req: AuthedRequest,
  ): Promise<{ factory: { lat: number; lng: number } | null }> {
    return {
      factory: await this.dispatchSettings.factoryLocation(
        actorFactoryId(req.user),
      ),
    };
  }

  @RequirePermission('estateOwners')
  @Get(':id')
  async findOne(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
  ): Promise<PublicEstate> {
    await this.assertLinked(req, id);
    return this.estatesService.findById(id, actorFactoryId(req.user));
  }

  @RequirePermissionLevel('edit', 'estateOwners')
  @Put(':id')
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateEstateDto,
    @Req() req: AuthedRequest,
  ): Promise<PublicEstate> {
    await this.assertLinked(req, id);
    return this.estatesService.update(id, dto, await this.resolveActor(req));
  }

  @RequirePermissionLevel('approve', 'estateOwners')
  @Patch(':id/deactivate')
  async deactivate(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
  ): Promise<PublicEstate> {
    await this.assertLinked(req, id);
    return this.estatesService.deactivate(id, await this.resolveActor(req));
  }

  // ── Estate Owner Lifetime History (EST-03 amended + EST-10) ──────

  /** Issue form helper (§4–5): open advance balance, 3-period average net, plan limits. */
  @RequirePermission('estateAdvances')
  @Scope('factory', 'insight')
  @Get(':id/advance-context')
  async advanceContext(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
  ): Promise<EstateAdvanceContext> {
    await this.assertLinked(req, id);
    return this.advanceView.context(id, actorFactoryId(req.user));
  }

  /**
   * The issuing limits for the typed `?amount=` and the self-issue check for the caller
   * (Estate-Owner-Advances-Addendum §4.8) — the same rules the issue runs again, so it needs the
   * same permission as issuing.
   */
  @RequirePermissionLevel('edit', 'estateAdvances')
  @Scope('factory', 'insight')
  @Get(':id/advance-limit')
  async advanceLimit(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
    @Query('amount') amount?: string,
  ): Promise<EstateAdvanceLimit> {
    await this.assertLinked(req, id);
    const { limit, selfIssue } = await this.estatesService.advanceIssueCheck(
      id,
      await this.resolveActor(req),
      parseLimitAmount(amount),
    );
    return { limit, selfIssue };
  }

  /** §3 — the shared selector every Lifetime Summary figure comes from. */
  @RequirePermission('estateOwners', 'fertilizer')
  @Scope('factory', 'insight')
  @Get(':id/lifetime')
  async lifetimeMetrics(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
  ): Promise<EstateLifetimeMetrics> {
    await this.assertLinked(req, id);
    return this.lifetimeService.lifetime(id, actorFactoryId(req.user));
  }

  /** §5 — the merged Delivery/Fertilizer/Settlement/Advance/Account feed. */
  @RequirePermission('estateOwners')
  @Scope('factory', 'insight')
  @Get(':id/timeline')
  async timeline(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
    @Query('type') type?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ): Promise<TimelinePage> {
    await this.assertLinked(req, id);
    return this.lifetimeService.timeline(id, actorFactoryId(req.user), {
      type,
      from,
      to,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  /** §9 — EST-09 pre-scoped to this owner. */
  @RequirePermission('estateOwners')
  @Scope('factory', 'insight')
  @Get(':id/analytics')
  async analytics(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
  ): Promise<EstateAnalytics> {
    await this.assertLinked(req, id);
    return this.lifetimeService.analytics(id, actorFactoryId(req.user));
  }

  /** §7 — paginated Deliveries tab, default window last 90 days. */
  @RequirePermission('estateOwners')
  @Scope('factory', 'insight')
  @Get(':id/deliveries')
  async deliveries(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ): Promise<PaginatedResult<PublicCollection>> {
    await this.assertLinked(req, id);
    return this.lifetimeService.deliveries(id, actorFactoryId(req.user), {
      from,
      to,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  /** §7 — paginated Payments tab, default window last 90 days. */
  @RequirePermission('estateOwners')
  @Scope('factory', 'insight')
  @Get(':id/payments')
  async payments(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ): Promise<PaginatedResult<PublicSettlement>> {
    await this.assertLinked(req, id);
    return this.lifetimeService.payments(id, actorFactoryId(req.user), {
      from,
      to,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  /**
   * §7 — paginated Advances tab, default window last 90 days. Distinct route
   * shape from the global `GET /estates/advances` above (an extra `:id`
   * segment), so there's no ordering conflict between the two.
   */
  @RequirePermission('estateAdvances')
  @Scope('factory', 'insight')
  @Get(':id/advances')
  async advancesForEstate(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ): Promise<PaginatedResult<PublicAdvance>> {
    await this.assertLinked(req, id);
    return this.lifetimeService.advancesFor(id, actorFactoryId(req.user), {
      from,
      to,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  /**
   * EST-03 amended — paginated Fertilizer tab, default window last 90 days.
   * The Timeline's Fertilizer entries' `recordHref` deep-links here.
   */
  @RequirePermission('estateOwners')
  @Scope('factory', 'insight')
  @Get(':id/fertilizer')
  async fertilizerForEstate(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ): Promise<PaginatedResult<EstateFertilizerRecord>> {
    await this.assertLinked(req, id);
    return this.lifetimeService.fertilizerFor(id, actorFactoryId(req.user), {
      from,
      to,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  /** Resolves the JWT's `sub` to the acting user's display name + role for stamping. */
  private async resolveActor(req: AuthedRequest): Promise<Actor> {
    const sub = Number(req.user.sub);
    const [profile, nic] = await Promise.all([
      this.usersService.getProfile(sub),
      this.usersService.getNic(sub),
    ]);
    return {
      name: profile?.name ?? 'Unknown',
      role: req.user.role,
      sub,
      nic,
      factoryId: req.user.factoryId,
    };
  }

  /**
   * The estates this portal user's factory works with (an approved or suspended link). The
   * estate list, directory, detail and every detail tab (lifetime, timeline, analytics,
   * deliveries, payments, advances, fertilizer, advance context and limit) show only these
   * (Multi-Factory-Addendum §4), with only this factory's figures.
   */
  private linkedEstates(req: AuthedRequest): Promise<Set<number>> {
    return this.memberships.linkedEstateIds(actorFactoryId(req.user));
  }

  /**
   * An estate this factory doesn't work with is answered as unknown — the same 404 for viewing,
   * editing (details, bank, map location) and deactivating — before anything is read or written.
   */
  private async assertLinked(req: AuthedRequest, id: string): Promise<void> {
    const linked = await this.linkedEstates(req);
    if (!linked.has(parseEstateId(id))) {
      throw new NotFoundException(`No estate "${id}".`);
    }
  }
}
