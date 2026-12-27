import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { InjectRepository } from '@nestjs/typeorm';
import type { Request } from 'express';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { Repository } from 'typeorm';
import { User } from '../users/user.entity';
import type {
  PlatformJwtPayload,
  PlatformPrincipal,
} from './jwt-payload.interface';

const PLATFORM_PASSWORD_PATHS = [
  '/auth/platform/me',
  '/auth/platform/change-password',
];

@Injectable()
export class PlatformJwtStrategy extends PassportStrategy(
  Strategy,
  'platform-jwt',
) {
  constructor(
    configService: ConfigService,
    @InjectRepository(User) private readonly users: Repository<User>,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: configService.getOrThrow<string>('JWT_SECRET'),
      passReqToCallback: true,
    });
  }

  async validate(
    req: Request,
    payload: PlatformJwtPayload,
  ): Promise<PlatformPrincipal> {
    if (payload.role !== 'SUPER_ADMIN') {
      throw new UnauthorizedException(
        'This token cannot access platform auth.',
      );
    }

    const userId = Number(payload.sub);
    if (!Number.isSafeInteger(userId) || userId < 1) {
      throw new UnauthorizedException();
    }

    const user = await this.users.findOne({ where: { id: userId } });
    if (
      !user ||
      user.role !== 'SUPER_ADMIN' ||
      user.status !== 'ACTIVE' ||
      (payload.tv ?? 0) !== (user.token_version ?? 0)
    ) {
      throw new UnauthorizedException(
        'This platform session is no longer valid.',
      );
    }

    if (
      user.must_change_password &&
      !PLATFORM_PASSWORD_PATHS.includes(
        (req.originalUrl ?? req.url ?? '')
          .split('?')[0]
          .replace(/\/+$/, '')
          .toLowerCase(),
      )
    ) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'PASSWORD_CHANGE_REQUIRED',
        message: 'Change your temporary password to continue.',
      });
    }

    return {
      sub: String(user.id),
      role: 'SUPER_ADMIN',
      tv: user.token_version ?? 0,
      name: user.name,
      email: user.email ?? '',
      mustChangePassword: user.must_change_password,
    };
  }
}
