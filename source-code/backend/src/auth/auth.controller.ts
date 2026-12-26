import {
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  AuthService,
  type AgentLoginResult,
  type AgentSessionResult,
  type LoginResult,
  type PlatformLoginResult,
  type PlatformPublicUser,
  type PortalSessionState,
  type PublicUser,
} from './auth.service';
import { AgentJwtGuard } from './agent-jwt.guard';
import {
  ChangePasswordDto,
  PortalChangePasswordDto,
} from './dto/change-password.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { LoginDto } from './dto/login.dto';
import { JwtAuthGuard } from './jwt-auth.guard';
import type { AgentJwtPayload, JwtPayload } from './jwt-payload.interface';
import { SkipThrottle } from '@nestjs/throttler';
import { PortalOnly } from './permissions';
import { PlatformLoginDto } from './dto/platform-login.dto';
import { PlatformJwtGuard } from './platform-jwt.guard';
import type { PlatformPrincipal } from './jwt-payload.interface';
import { Scope } from './factory-scope';

@Scope('self')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @SkipThrottle({ short: true, medium: true, long: true })
  @Scope('public')
  @Post('login')
  login(@Body() dto: LoginDto): Promise<LoginResult> {
    return this.authService.login(dto.phone, dto.password);
  }

  @Scope('public')
  @Post('platform/login')
  platformLogin(@Body() dto: PlatformLoginDto): Promise<PlatformLoginResult> {
    return this.authService.platformLogin(dto.email, dto.password);
  }

  @UseGuards(PlatformJwtGuard)
  @Scope('platform')
  @Get('platform/me')
  platformMe(
    @Req() req: Request & { user: PlatformPrincipal },
  ): Promise<PlatformPublicUser> {
    return this.authService.platformMe(Number(req.user.sub));
  }

  @UseGuards(PlatformJwtGuard)
  @Scope('platform')
  @Post('platform/change-password')
  changePlatformPassword(
    @Body() dto: ChangePasswordDto,
    @Req() req: Request & { user: PlatformPrincipal },
  ): Promise<PlatformLoginResult> {
    return this.authService.changePlatformPassword(
      Number(req.user.sub),
      dto.currentPassword,
      dto.newPassword,
    );
  }

  /** Mobile collection-agent sign-in — a separate token audience from the portal. */
  @Scope('public')
  @Post('agent/login')
  agentLogin(@Body() dto: LoginDto): Promise<AgentLoginResult> {
    return this.authService.agentLogin(dto.phone, dto.password);
  }

  @UseGuards(AgentJwtGuard)
  @Get('agent/session')
  agentSession(
    @Req() req: Request & { user: AgentJwtPayload },
  ): Promise<AgentSessionResult> {
    return this.authService.agentSession(Number(req.user.sub));
  }

  /** The temporary password a newly registered agent was given must be changed before anything else works. */
  @UseGuards(AgentJwtGuard)
  @Post('agent/change-password')
  async changeAgentPassword(
    @Body() dto: ChangePasswordDto,
    @Req() req: Request & { user: AgentJwtPayload },
  ): Promise<{ ok: true; accessToken: string }> {
    const { accessToken } = await this.authService.changeAgentPassword(
      Number(req.user.sub),
      dto.currentPassword,
      dto.newPassword,
    );
    // The change ends every other session; this device continues with the new token.
    return { ok: true, accessToken };
  }

  /** Agent sign-out: the current token (and any other for this login) stops working. */
  @UseGuards(AgentJwtGuard)
  @Post('agent/logout')
  async agentLogout(
    @Req() req: Request & { user: AgentJwtPayload },
  ): Promise<{ ok: true }> {
    await this.authService.agentLogout(Number(req.user.sub));
    return { ok: true };
  }

  /**
   * Portal password change (and the forced change after a temporary password). Returns a fresh
   * token: the change bumps the token version, which ends every other session.
   */
  @PortalOnly()
  @UseGuards(JwtAuthGuard)
  @Post('change-password')
  changePassword(
    @Body() dto: PortalChangePasswordDto,
    @Req() req: Request & { user: JwtPayload },
  ): Promise<LoginResult> {
    return this.authService.changePortalPassword(
      Number(req.user.sub),
      {
        currentPassword: dto.currentPassword,
        newPassword: dto.newPassword,
        confirmPassword: dto.confirmPassword,
      },
      req.user.sid,
    );
  }

  /**
   * Portal heartbeat (idle timeout, Users-Roles-Addendum §4b). The portal sends it only after
   * real user input — never from a refetch or poll — so it is the one request that counts as
   * activity. An idle or ended session is refused by the guard before it gets here.
   */
  @PortalOnly()
  @UseGuards(JwtAuthGuard)
  @HttpCode(200)
  @Post('activity')
  activity(
    @Req() req: Request & { user: JwtPayload },
  ): Promise<{ ok: true; idleMinutes: number }> {
    return this.authService.portalActivity(req.user.sid);
  }

  /** Portal sign-out: ends this session on the server, not only in the browser. */
  @PortalOnly()
  @UseGuards(JwtAuthGuard)
  @HttpCode(200)
  @Post('logout')
  async logout(
    @Req() req: Request & { user: JwtPayload },
  ): Promise<{ ok: true }> {
    await this.authService.portalLogout(req.user.sid);
    return { ok: true };
  }

  /**
   * Is this session still alive, and when did the server last see activity? Read-only: it never
   * counts as activity. A tab asks before signing itself out for inactivity, so a wrong browser
   * clock (or a heartbeat it missed) can't sign out a session the server still holds.
   */
  @PortalOnly()
  @UseGuards(JwtAuthGuard)
  @Get('session')
  session(
    @Req() req: Request & { user: JwtPayload },
  ): Promise<PortalSessionState> {
    return this.authService.portalSession(req.user.sid);
  }

  @PortalOnly()
  @UseGuards(JwtAuthGuard)
  @Get('me')
  me(@Req() req: Request & { user: JwtPayload }): Promise<PublicUser> {
    return this.authService.me(Number(req.user.sub));
  }

  /**
   * Profile: save your own contact email. The user is the token's subject, never a value from
   * the request, so nobody can change another person's profile here.
   */
  @PortalOnly()
  @UseGuards(JwtAuthGuard)
  @Patch('me')
  updateMe(
    @Body() dto: UpdateProfileDto,
    @Req() req: Request & { user: JwtPayload },
  ): Promise<PublicUser> {
    return this.authService.updateOwnEmail(Number(req.user.sub), dto.email);
  }
}
