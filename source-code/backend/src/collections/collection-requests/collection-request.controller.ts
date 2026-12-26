import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { ExtractJwt } from 'passport-jwt';
import { AuthService } from '../../auth/auth.service';

import { CollectionRequestService } from './collection-request.service';
import { CollectionRequestDto } from './dto/create-collection-request.dto';
import { CancelCollectionRequestDto } from './dto/cancel-collection-request.dto';
import { PatchCollectionRequestDto } from './dto/patch-collection-request.dto';
import { Scope } from '../../auth/factory-scope';

@Scope('owner')
@Controller('collection-request')
export class CollectionRequestController {
  constructor(
    private readonly collectionRequests: CollectionRequestService,
    private readonly authService: AuthService,
  ) {}

  @Post('create')
  async create(@Body() dto: CollectionRequestDto, @Req() req: Request) {
    const { userId, role } = await this.authenticate(req);
    return this.collectionRequests.create(dto, userId, role);
  }

  @Get()
  async listForOwner(@Req() req: Request) {
    const { userId, role } = await this.authenticate(req);
    return this.collectionRequests.listForOwner(userId, role);
  }

  @Get('estates')
  async listOwnerEstates(@Req() req: Request) {
    const { userId, role } = await this.authenticate(req);
    return this.collectionRequests.listOwnerEstates(userId, role);
  }

  @Get(':id')
  async getOne(@Param('id', ParseIntPipe) id: number, @Req() req: Request) {
    const { userId, role } = await this.authenticate(req);
    return this.collectionRequests.getOne(id, userId, role);
  }

  @Put(':id')
  async replace(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CollectionRequestDto,
    @Req() req: Request,
  ) {
    const { userId, role } = await this.authenticate(req);
    return this.collectionRequests.updatePending(
      id,
      { estateId: dto.estateId, notes: dto.notes ?? null },
      userId,
      role,
    );
  }

  @Patch(':id')
  async patch(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: PatchCollectionRequestDto,
    @Req() req: Request,
  ) {
    const { userId, role } = await this.authenticate(req);
    return this.collectionRequests.updatePending(id, dto, userId, role);
  }

  @Post(':id/cancel')
  async cancelPending(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CancelCollectionRequestDto,
    @Req() req: Request,
  ) {
    const { userId, role } = await this.authenticate(req);
    return this.collectionRequests.cancelPending(id, dto.reason, userId, role);
  }

  private async authenticate(req: Request) {
    const token = ExtractJwt.fromAuthHeaderAsBearerToken()(req);
    return this.authService.requireEstateSession(token);
  }
}
