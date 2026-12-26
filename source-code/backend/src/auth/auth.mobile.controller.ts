import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  AuthService,
  type AgentLoginResult,
  type LoginResult,
  type PublicUser,
} from './auth.service';
import { PasswordResetService } from './password-reset.service';
import { LoginDto } from './dto/login.dto';
import { RequestPasswordResetDto } from './dto/request-password-reset.dto';
import { VerifyPasswordResetDto } from './dto/verify-password-reset.dto';
import { ConfirmPasswordResetDto } from './dto/confirm-password-reset.dto';
import { RegisterDto } from './dto/register.dto';
import { RegisterEstateManagerDto } from './dto/register-estate-manager.dto';
import { ExtractJwt } from 'passport-jwt';
import { JwtAuthGuard } from './jwt-auth.guard';
import type { JwtPayload } from './jwt-payload.interface';
import { SkipThrottle } from '@nestjs/throttler';
import { PortalOnly } from './permissions';
import { Scope } from './factory-scope';

@Scope('public')
@Controller('auth/mobile')
export class AuthMobileController {
  constructor(
    private readonly authService: AuthService,
    private readonly passwordResetService: PasswordResetService,
  ) {}

  @SkipThrottle({ short: true, medium: true, long: true })
  @Post('login')
  login(@Body() dto: LoginDto): Promise<LoginResult | AgentLoginResult> {
    return this.authService.mobileLogin(dto.phone, dto.password);
  }

  @SkipThrottle({ short: true, medium: true, long: true })
  @Post('register')
  register(@Body() dto: RegisterDto): Promise<LoginResult> {
    return this.authService.register(
      dto.name,
      dto.phone,
      dto.nic,
      dto.password,
    );
  }

  @HttpCode(HttpStatus.ACCEPTED)
  @Post('password-reset/request')
  requestPasswordReset(@Body() dto: RequestPasswordResetDto) {
    return this.passwordResetService.requestOtp(dto.phone, dto.nic);
  }

  @Post('password-reset/verify')
  @HttpCode(HttpStatus.OK)
  verifyPasswordReset(@Body() dto: VerifyPasswordResetDto) {
    return this.passwordResetService.verifyOtp(dto.phone, dto.otp);
  }

  @Post('password-reset/confirm')
  @HttpCode(HttpStatus.OK)
  confirmPasswordReset(@Body() dto: ConfirmPasswordResetDto) {
    return this.passwordResetService.confirmPasswordReset(
      dto.phone,
      dto.resetToken,
      dto.newPassword,
    );
  }

  @Scope('owner')
  @Post('estate-managers')
  registerManager(@Req() req: Request, @Body() dto: RegisterEstateManagerDto) {
    return this.authService.registerEstateManager(
      ExtractJwt.fromAuthHeaderAsBearerToken()(req),
      dto,
    );
  }

  @PortalOnly()
  @UseGuards(JwtAuthGuard)
  @Scope('self')
  @Get('me')
  me(@Req() req: Request & { user: JwtPayload }): Promise<PublicUser> {
    return this.authService.me(Number(req.user.sub));
  }
}
