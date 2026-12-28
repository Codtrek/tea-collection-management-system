import {
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { Request } from 'express';
import { ExtractJwt } from 'passport-jwt';
import { PORTAL_ROLES } from '../admin/admin-map';
import { AuthService } from '../auth/auth.service';
import { AGENT_ROLE } from '../auth/jwt-payload.interface';

export interface UploadPrincipal {
  sub: string;
  role: string;
}

type Kind = 'portal' | 'agent' | 'estate';

/** Which sign-in a token claims to be. Only picks the check: that check verifies the token. */
export function claimedKind(token: string): Kind | null {
  let role: unknown;
  try {
    const part = token.split('.')[1] ?? '';
    role = (
      JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as {
        role?: unknown;
      }
    ).role;
  } catch {
    return null;
  }
  if (role === AGENT_ROLE) return 'agent';
  if (role === 'Estate Owner' || role === 'Estate Manager') return 'estate';
  if ((PORTAL_ROLES as unknown[]).includes(role)) return 'portal';
  return null;
}

/**
 * Who may call `/uploads`: signed-in portal staff, collection agents, estate owners and estate
 * managers. Each token goes to the one sign-in check of its kind, and that check's own answer is
 * kept: an idle portal session or a temporary password gets its usual 401, not a vague refusal.
 * What each role may upload is decided in the controller.
 */
@Injectable()
export class UploadAuthGuard implements CanActivate {
  private readonly portal: CanActivate = new (AuthGuard('jwt'))();
  private readonly agent: CanActivate = new (AuthGuard('jwt-agent'))();

  constructor(private readonly authService: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context
      .switchToHttp()
      .getRequest<Request & { user?: UploadPrincipal }>();
    const token = ExtractJwt.fromAuthHeaderAsBearerToken()(req);
    if (!token) throw new UnauthorizedException();

    const kind = claimedKind(token);
    if (kind === 'estate') {
      const estate = await this.authService.requireEstateSession(token);
      req.user = { sub: String(estate.userId), role: estate.role };
      return true;
    }
    if (kind === null) throw new UnauthorizedException();
    const check = kind === 'agent' ? this.agent : this.portal;
    if (!(await check.canActivate(context))) throw new UnauthorizedException();
    const user = req.user as { sub?: unknown; role?: unknown } | undefined;
    const sub = user?.sub;
    const role = user?.role;
    if (typeof role !== 'string' || !role) throw new UnauthorizedException();
    if (typeof sub !== 'string' && typeof sub !== 'number') {
      throw new UnauthorizedException();
    }
    req.user = { sub: String(sub), role };
    return true;
  }
}
