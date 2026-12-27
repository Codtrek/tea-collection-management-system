import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { AdminPrincipal } from './admin-jwt.strategy';
import { ADMIN_ROLES_METADATA } from './admin-roles.decorator';
import type { AdminRole } from './admin-auth.constants';

@Injectable()
export class AdminRolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<AdminRole[]>(
      ADMIN_ROLES_METADATA,
      [context.getHandler(), context.getClass()],
    );
    if (!required?.length) return true;

    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: AdminPrincipal }>();
    if (!request.user) throw new UnauthorizedException();
    if (!required.includes(request.user.role)) {
      throw new ForbiddenException(
        'Your admin role cannot perform this action.',
      );
    }
    return true;
  }
}
