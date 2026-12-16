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
import {
  ADMIN_AUTH_AUDIENCE,
  ADMIN_AUTH_COOKIE,
  ADMIN_ROLES,
  ADMIN_SESSION_SCOPE,
  PASSWORD_CHANGE_ONLY_SCOPE,
  type AdminRole,
  type AdminTokenScope,
} from './admin-auth.constants';

interface AdminJwtPayload {
  sub: string;
  aud: string;
  scope: AdminTokenScope;
  role?: AdminRole;
  tokenVersion: number;
}

export interface AdminPrincipal {
  userId: number;
  role: AdminRole;
  scope: AdminTokenScope;
  tokenVersion: number;
}

function adminCookieExtractor(request: Request): string | null {
  const header = request.headers.cookie;
  if (!header) return null;

  let token: string | null = null;
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() !== ADMIN_AUTH_COOKIE) continue;
    if (token !== null) return null;

    try {
      token = decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      return null;
    }
  }
  return token;
}

@Injectable()
export class AdminJwtStrategy extends PassportStrategy(
  Strategy,
  'admin-jwt',
) {
  constructor(
    config: ConfigService,
    @InjectRepository(User) private readonly users: Repository<User>,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([adminCookieExtractor]),
      ignoreExpiration: false,
      secretOrKey: config.getOrThrow<string>('JWT_SECRET'),
      audience: ADMIN_AUTH_AUDIENCE,
      passReqToCallback: true,
    });
  }

  async validate(
    request: Request,
    payload: AdminJwtPayload,
  ): Promise<AdminPrincipal> {
    if (
      payload.aud !== ADMIN_AUTH_AUDIENCE ||
      ![ADMIN_SESSION_SCOPE, PASSWORD_CHANGE_ONLY_SCOPE].includes(payload.scope)
    ) {
      throw new UnauthorizedException();
    }

    const userId = Number(payload.sub);
    if (!Number.isSafeInteger(userId) || userId < 1) {
      throw new UnauthorizedException();
    }

    const user = await this.users.findOne({ where: { id: userId } });
    if (
      !user ||
      user.status !== 'ACTIVE' ||
      !ADMIN_ROLES.includes(user.role as AdminRole) ||
      payload.tokenVersion !== user.token_version
    ) {
      throw new UnauthorizedException();
    }

    if (
      payload.scope === ADMIN_SESSION_SCOPE &&
      payload.role !== user.role
    ) {
      throw new UnauthorizedException();
    }

    const path = (request.originalUrl ?? request.url ?? '')
      .split('?')[0]
      .replace(/\/+$/, '')
      .toLowerCase();
    const isPasswordChange =
      request.method === 'POST' && path === '/admin/auth/change-password';
    if (user.must_change_password && !isPasswordChange) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'PASSWORD_CHANGE_REQUIRED',
        message: 'Change your temporary password to continue.',
      });
    }
    if (payload.scope === PASSWORD_CHANGE_ONLY_SCOPE && !isPasswordChange) {
      throw new UnauthorizedException();
    }

    return {
      userId: user.id,
      role: user.role as AdminRole,
      scope: payload.scope,
      tokenVersion: user.token_version,
    };
  }
}
