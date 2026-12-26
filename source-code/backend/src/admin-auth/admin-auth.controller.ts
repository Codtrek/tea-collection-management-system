import {
  Body,
  Controller,
  Get,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { AdminAuthService } from './admin-auth.service';
import { ADMIN_AUTH_COOKIE } from './admin-auth.constants';
import { AdminJwtGuard } from './admin-jwt.guard';
import type { AdminPrincipal } from './admin-jwt.strategy';
import { AdminLoginDto } from './dto/admin-login.dto';
import { ChangeAdminPasswordDto } from './dto/change-admin-password.dto';
import { RequestTempPasswordDto } from './dto/request-temp-password.dto';
import { Scope } from '../auth/factory-scope';

const COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'strict' as const,
  path: '/',
};

type AdminRequest = Request & { user: AdminPrincipal };

function auditContext(request: Request) {
  return {
    ipAddress: request.ip ?? null,
    userAgent: request.get('user-agent') ?? null,
  };
}

@Scope('platform')
@Controller('admin/auth')
export class AdminAuthController {
  constructor(private readonly auth: AdminAuthService) {}

  @Throttle({ auth: { limit: 5, ttl: 60_000 } })
  @Scope('public')
  @Post('login')
  async login(
    @Body() dto: AdminLoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.auth.login(dto, auditContext(request));
    response.cookie(ADMIN_AUTH_COOKIE, result.token, {
      ...COOKIE_OPTIONS,
      maxAge: result.maxAgeMs,
    });
    return result.body;
  }

  @UseGuards(AdminJwtGuard)
  @Post('change-password')
  async changePassword(
    @Body() dto: ChangeAdminPasswordDto,
    @Req() request: AdminRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.auth.changePassword(
      request.user,
      dto,
      auditContext(request),
    );
    response.cookie(ADMIN_AUTH_COOKIE, result.token, {
      ...COOKIE_OPTIONS,
      maxAge: result.maxAgeMs,
    });
    return result.body;
  }

  @Throttle({ auth: { limit: 5, ttl: 60_000 } })
  @Scope('public')
  @Post('request-temp-password')
  requestTempPassword(
    @Body() dto: RequestTempPasswordDto,
    @Req() request: Request,
  ) {
    return this.auth.requestTempPassword(dto.email, auditContext(request));
  }

  @UseGuards(AdminJwtGuard)
  @Get('me')
  me(@Req() request: AdminRequest) {
    return this.auth.me(request.user);
  }

  @UseGuards(AdminJwtGuard)
  @Post('logout')
  async logout(
    @Req() request: AdminRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ ok: true }> {
    await this.auth.logout(request.user, auditContext(request));
    response.clearCookie(ADMIN_AUTH_COOKIE, COOKIE_OPTIONS);
    return { ok: true };
  }
}
