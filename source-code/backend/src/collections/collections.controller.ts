import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { UsersService } from '../users/users.service';
import type {
  PublicCollection,
  PublicCorrectionRequest,
  PublicRevision,
} from './collection-map';
import { type Actor, CollectionsService } from './collections.service';
import { GradingNotificationService } from './grading-notification.service';
import { type GradingContext, GradingService } from './grading.service';
import { CreateExceptionDto } from './dto/create-exception.dto';
import { DecideCorrectionDto } from './dto/decide-correction.dto';
import { RequestCorrectionDto } from './dto/request-correction.dto';
import { SetGradeLinesDto } from './dto/set-grade-lines.dto';
import { UpdateCollectionDto } from './dto/update-collection.dto';
import {
  RequirePermission,
  RequirePermissionLevel,
  ServiceChecked,
} from '../auth/permissions';
import { Scope } from '../auth/factory-scope';
import { actorFactoryId } from '../auth/session-check';

type AuthedRequest = Request & { user: JwtPayload & { factoryId?: number } };

@Scope('factory', 'collections')
@Controller('collections')
@UseGuards(JwtAuthGuard)
export class CollectionsController {
  constructor(
    private readonly collectionsService: CollectionsService,
    private readonly grading: GradingService,
    private readonly ownerNotifications: GradingNotificationService,
    private readonly usersService: UsersService,
  ) {}

  /** This factory's records; `pendingCorrectionId` marks the ones a Manager has a correction to decide on. */
  @RequirePermission('collection')
  @Get()
  async findAll(@Req() req: AuthedRequest): Promise<PublicCollection[]> {
    const factoryId = actorFactoryId(req.user);
    const [rows, pending] = await Promise.all([
      this.collectionsService.findAll(factoryId),
      this.grading.pendingCorrections(factoryId),
    ]);
    return rows.map((r) =>
      pending.has(r.id) ? { ...r, pendingCorrectionId: pending.get(r.id) } : r,
    );
  }

  @RequirePermission('collection')
  @Get(':id')
  findOne(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
  ): Promise<PublicCollection> {
    return this.detail(id, actorFactoryId(req.user));
  }

  /** Estate weight, tolerance, usual range — what the grading review step warns against. */
  @RequirePermission('collection')
  @Get(':id/grading-context')
  gradingContext(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
  ): Promise<GradingContext> {
    return this.grading.context(id, actorFactoryId(req.user));
  }

  @RequirePermission('collection')
  @Get(':id/revisions')
  revisions(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
  ): Promise<PublicRevision[]> {
    return this.grading.listRevisions(id, actorFactoryId(req.user));
  }

  @RequirePermission('collection')
  @Get(':id/corrections')
  corrections(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
  ): Promise<PublicCorrectionRequest[]> {
    return this.grading.listCorrections(id, actorFactoryId(req.user));
  }

  @RequirePermissionLevel('edit', 'collection')
  @Put(':id')
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateCollectionDto,
    @Req() req: AuthedRequest,
  ): Promise<PublicCollection> {
    return this.collectionsService.update(
      id,
      dto,
      await this.resolveActor(req),
    );
  }

  @RequirePermissionLevel('edit', 'collection')
  @Post()
  async createException(
    @Body() dto: CreateExceptionDto,
    @Req() req: AuthedRequest,
  ): Promise<PublicCollection> {
    return this.collectionsService.createException(
      dto,
      await this.resolveActor(req),
    );
  }

  /**
   * Factory-side grading — grade lines are never written by agents or owners. The first save
   * grades + confirms; while the delivery is OPEN the same call edits it (a reason is required).
   */
  @ServiceChecked(
    'grading / gradingApproval keys, the grading window and record state (GradingService)',
  )
  @Put(':id/grade-lines')
  async setGradeLines(
    @Param('id') id: string,
    @Body() dto: SetGradeLinesDto,
    @Req() req: AuthedRequest,
  ): Promise<PublicCollection> {
    const actor = await this.resolveActor(req);
    await this.grading.setGradeLines(id, dto, actor);
    return this.detail(id, actor.factoryId!);
  }

  /** End the OPEN window now (also releases the held owner notification). */
  @ServiceChecked(
    'grading / gradingApproval keys, the grading window and record state (GradingService)',
  )
  @Post(':id/finalize')
  async finalize(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
  ): Promise<PublicCollection> {
    const actor = await this.resolveActor(req);
    await this.grading.finalize(id, actor);
    return this.detail(id, actor.factoryId!);
  }

  @ServiceChecked(
    'grading / gradingApproval keys, the grading window and record state (GradingService)',
  )
  @Post(':id/corrections')
  async requestCorrection(
    @Param('id') id: string,
    @Body() dto: RequestCorrectionDto,
    @Req() req: AuthedRequest,
  ): Promise<PublicCorrectionRequest> {
    return this.grading.requestCorrection(
      id,
      dto,
      await this.resolveActor(req),
    );
  }

  @ServiceChecked(
    'grading / gradingApproval keys, the grading window and record state (GradingService)',
  )
  @Post('corrections/:requestId/approve')
  async approveCorrection(
    @Param('requestId', ParseIntPipe) requestId: number,
    @Body() dto: DecideCorrectionDto,
    @Req() req: AuthedRequest,
  ): Promise<PublicCollection> {
    const actor = await this.resolveActor(req);
    const id = await this.grading.approveCorrection(requestId, dto, actor);
    return this.detail(id, actor.factoryId!);
  }

  @ServiceChecked(
    'grading / gradingApproval keys, the grading window and record state (GradingService)',
  )
  @Post('corrections/:requestId/reject')
  async rejectCorrection(
    @Param('requestId', ParseIntPipe) requestId: number,
    @Body() dto: DecideCorrectionDto,
    @Req() req: AuthedRequest,
  ): Promise<PublicCollection> {
    const actor = await this.resolveActor(req);
    const id = await this.grading.rejectCorrection(requestId, dto, actor);
    return this.detail(id, actor.factoryId!);
  }

  /** Officer resend of a failed owner notification. */
  @ServiceChecked(
    'grading / gradingApproval keys, the grading window and record state (GradingService)',
  )
  @Post(':id/notification/resend')
  async resendNotification(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
  ): Promise<PublicCollection> {
    const actor = await this.resolveActor(req);
    await this.grading.requireGradingEdit(actor);
    await this.ownerNotifications.assertDelivery(id, actor.factoryId!);
    await this.ownerNotifications.resend(id, actor);
    return this.detail(id, actor.factoryId!);
  }

  private async detail(
    id: string,
    factoryId: number,
  ): Promise<PublicCollection> {
    return this.grading.decorate(
      await this.collectionsService.findById(id, factoryId),
    );
  }

  /**
   * Resolves the JWT's `sub` to the acting user's display name + role for stamping, with the
   * factory from the session (403 when the login has none).
   */
  private async resolveActor(req: AuthedRequest): Promise<Actor> {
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
