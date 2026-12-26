import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { AdminRoles } from './admin-roles.decorator';
import { AdminJwtGuard } from './admin-jwt.guard';
import type { AdminPrincipal } from './admin-jwt.strategy';
import { AdminRolesGuard } from './admin-roles.guard';
import { PlatformAdminsService } from './platform-admins.service';
import { CreatePlatformAdminDto } from './dto/create-platform-admin.dto';
import { SetPlatformAdminStatusDto } from './dto/set-platform-admin-status.dto';
import { Scope } from '../auth/factory-scope';

type AdminRequest = Request & { user: AdminPrincipal };

function auditContext(request: Request) {
  return {
    ipAddress: request.ip ?? null,
    userAgent: request.get('user-agent') ?? null,
  };
}

@Scope('platform')
@Controller('admin/platform-admins')
@UseGuards(AdminJwtGuard, AdminRolesGuard)
@AdminRoles('SUPER_ADMIN')
export class PlatformAdminsController {
  constructor(private readonly admins: PlatformAdminsService) {}

  @Get()
  list() {
    return this.admins.list();
  }

  @Post()
  create(
    @Body() dto: CreatePlatformAdminDto,
    @Req() request: AdminRequest,
  ) {
    return this.admins.create(dto, request.user, auditContext(request));
  }

  @Post(':id/reset-password')
  resetPassword(
    @Param('id', ParseIntPipe) id: number,
    @Req() request: AdminRequest,
  ) {
    return this.admins.resetPassword(id, request.user, auditContext(request));
  }

  @Patch(':id/status')
  setStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SetPlatformAdminStatusDto,
    @Req() request: AdminRequest,
  ) {
    return this.admins.setStatus(
      id,
      dto,
      request.user,
      auditContext(request),
    );
  }
}
