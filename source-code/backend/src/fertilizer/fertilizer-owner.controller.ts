import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { ExtractJwt } from 'passport-jwt';
import { AuthService } from '../auth/auth.service';
import { Scope } from '../auth/factory-scope';
import type { EstateActor } from '../plucking/plucking-access.service';
import {
  OwnerApproveDto,
  OwnerChargesQuery,
  OwnerCreateRequestsDto,
  OwnerPricesQuery,
  OwnerRejectDto,
  OwnerRequestListQuery,
} from './dto/fertilizer-owner.dto';
import { FertilizerOwnerService } from './fertilizer-owner.service';

/** 'EST-0001' or '1' → 1 (the DTOs already checked the shape). */
const estateNo = (v: string | undefined): number | undefined =>
  v === undefined ? undefined : Number(/(\d+)$/.exec(v)![1]);

/**
 * The estate app's fertilizer screens (#222). Estate owners and managers only: owners reach their
 * own estates, a manager the estate they manage; anything else is 404. The screens themselves are
 * the mobile team's (owner app #225, estate manager screens).
 */
@Scope('owner')
@Controller('mobile')
export class FertilizerOwnerController {
  constructor(
    private readonly auth: AuthService,
    private readonly owner: FertilizerOwnerService,
  ) {}

  private actor(req: Request): Promise<EstateActor> {
    return this.auth.requireEstateSession(
      ExtractJwt.fromAuthHeaderAsBearerToken()(req),
    );
  }

  /**
   * The asking factory's active items with today's price, before asking (#192: fertilizer and
   * beneficiary items; `kind` narrows it to one kind).
   */
  @Get('fertilizer/prices')
  async prices(@Req() req: Request, @Query() q: OwnerPricesQuery) {
    return this.owner.listPrices(
      await this.actor(req),
      estateNo(q.estateId)!,
      new Date(),
      q.kind,
    );
  }

  /** The caller's estates' requests; `waiting=true`: only those waiting for the owner. */
  @Get('fertilizer/requests')
  async list(@Req() req: Request, @Query() q: OwnerRequestListQuery) {
    return this.owner.list(await this.actor(req), {
      estateId: estateNo(q.estateId),
      waiting: q.waiting === 'true',
    });
  }

  @Get('fertilizer/requests/:id')
  async detail(@Req() req: Request, @Param('id') id: string) {
    return this.owner.detail(await this.actor(req), id);
  }

  /** The owner's order goes to the factory; a manager's waits for the owner. */
  @Post('estates/:estateId/fertilizer/requests')
  async create(
    @Req() req: Request,
    @Param('estateId', ParseIntPipe) estateId: number,
    @Body() dto: OwnerCreateRequestsDto,
  ) {
    return this.owner.create(await this.actor(req), estateId, dto);
  }

  /** The estate owner sends a manager's request on to the factory, optionally choosing the payment method. */
  @Post('fertilizer/requests/:id/owner-approve')
  async approve(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() dto: OwnerApproveDto,
  ) {
    // no body at all is a plain approval (Express leaves the body undefined)
    return this.owner.approve(await this.actor(req), id, dto?.paymentMethod);
  }

  /** The estate owner turns a manager's request down; the reason goes to the manager. */
  @Post('fertilizer/requests/:id/owner-reject')
  async reject(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() dto: OwnerRejectDto,
  ) {
    return this.owner.reject(await this.actor(req), id, dto?.reason);
  }

  /** What the owner owes for fertilizer, per estate. Owners only. */
  @Get('fertilizer/charges')
  async charges(@Req() req: Request, @Query() q: OwnerChargesQuery) {
    return this.owner.listCharges(await this.actor(req), estateNo(q.estateId));
  }
}
