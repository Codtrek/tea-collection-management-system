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
import { ComplaintsOwnerService } from './complaints-owner.service';
import {
  OwnerComplaintListQuery,
  OwnerDeliveriesQuery,
  OwnerRaiseComplaintDto,
} from './dto/complaint-owner.dto';

/** 'EST-0001' or '1' → 1 (the DTO already checked the shape). */
const estateNo = (v: string | undefined): number | undefined =>
  v === undefined ? undefined : Number(/(\d+)$/.exec(v)![1]);

/**
 * The estate app's complaints (#208). Estate owners and managers only: owners reach their own
 * estates, a manager the estate they manage (read only); anything else is 404. The screens are the
 * mobile team's.
 */
@Scope('owner')
@Controller('mobile')
export class ComplaintsOwnerController {
  constructor(
    private readonly auth: AuthService,
    private readonly owner: ComplaintsOwnerService,
  ) {}

  private actor(req: Request): Promise<EstateActor> {
    return this.auth.requireEstateSession(
      ExtractJwt.fromAuthHeaderAsBearerToken()(req),
    );
  }

  /** The estate's graded deliveries, newest first, 20 a page: kg and grades only. Owners only. */
  @Get('estates/:estateId/deliveries')
  async deliveries(
    @Req() req: Request,
    @Param('estateId', ParseIntPipe) estateId: number,
    @Query() q: OwnerDeliveriesQuery,
  ) {
    return this.owner.deliveries(await this.actor(req), estateId, q.page);
  }

  /** A weight complaint on the owner's own graded delivery. */
  @Post('collections/:deliveryId/complaints')
  async raiseWeight(
    @Req() req: Request,
    @Param('deliveryId') deliveryId: string,
    @Body() dto: OwnerRaiseComplaintDto,
  ) {
    return this.owner.raiseWeight(
      await this.actor(req),
      deliveryId,
      dto.description,
    );
  }

  /** A fertilizer complaint on the owner's own delivered request. */
  @Post('fertilizer/requests/:id/complaints')
  async raiseFertilizer(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() dto: OwnerRaiseComplaintDto,
  ) {
    return this.owner.raiseFertilizer(
      await this.actor(req),
      id,
      dto.description,
    );
  }

  /** Every complaint on the caller's estates, both kinds, newest first. */
  @Get('complaints')
  async list(@Req() req: Request, @Query() q: OwnerComplaintListQuery) {
    return this.owner.list(await this.actor(req), {
      estateId: estateNo(q.estateId),
      status: q.status,
    });
  }

  @Get('complaints/:id')
  async detail(@Req() req: Request, @Param('id') id: string) {
    return this.owner.detail(await this.actor(req), id);
  }
}
