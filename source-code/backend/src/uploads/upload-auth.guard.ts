import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
  type ExecutionContext,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { Request } from 'express';
import { ExtractJwt } from 'passport-jwt';
import { AuthService } from '../auth/auth.service';
import { allowedUploadMimeTypesForRole } from './strict-file-type.validator';

export interface UploadPrincipal {
  sub: string;
  role: string;
}

/**
 * Authenticates callers for POST /uploads:
 * - Factory portal JWT (`jwt`): only `Administrator` may upload (PDFs)
 * - Mobile collection agent JWT (`jwt-agent`): `CollectionAgent` (images)
 * - Estate Owner / Estate Manager JWT (`AuthService.requireEstateSession`): images
 *
 * Unauthenticated or invalid tokens receive 401 Unauthorized.
 * Authenticated roles without upload permission receive 403 Forbidden.
 */
@Injectable()
export class UploadAuthGuard extends AuthGuard(['jwt', 'jwt-agent']) {
  constructor(private readonly authService: AuthService) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context
      .switchToHttp()
      .getRequest<Request & { user?: UploadPrincipal }>();
    const token = ExtractJwt.fromAuthHeaderAsBearerToken()(req);
    if (!token) {
      throw new UnauthorizedException();
    }

    let authenticated = false;
    try {
      authenticated = Boolean(await super.canActivate(context));
    } catch {
      // Passport strategies reject Estate Owner / Estate Manager tokens; try estate session next.
      authenticated = false;
    }

    if (!authenticated) {
      const estate = await this.authService.requireEstateSession(token);
      req.user = { sub: String(estate.userId), role: estate.role };
    }

    const role = req.user?.role;
    if (!role || allowedUploadMimeTypesForRole(role).length === 0) {
      throw new ForbiddenException(
        'Your role is not permitted to upload files.',
      );
    }

    return true;
  }
}
