import { Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { InjectRepository } from '@nestjs/typeorm';
import type { Request } from 'express';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { Repository } from 'typeorm';
import { PORTAL_ROLES } from '../admin/admin-map';
import { FactoryEmployee } from '../users/factory-employee.entity';
import { User } from '../users/user.entity';
import {
  AGENT_ROLE,
  type JwtPayload,
  type PortalPrincipal,
} from './jwt-payload.interface';
import { AuditService } from '../audit/audit.service';
import { factoryOf } from './factory-of';
import { sessionRefusal, sessionVerdict } from './portal-session';
import { PortalSessionService } from './portal-session.service';
import { SecuritySettingsService } from './security-settings';
import { checkPortalSession } from './session-check';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(FactoryEmployee)
    private readonly profiles: Repository<FactoryEmployee>,
    private readonly sessions: PortalSessionService,
    private readonly security: SecuritySettingsService,
    @Optional() private readonly audit?: AuditService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: configService.getOrThrow<string>('JWT_SECRET'),
      passReqToCallback: true,
    });
  }

  /**
   * The user row, the user's factory and the portal session, re-read on every request — see
   * `checkPortalSession` and `portal-session.ts`. No cache, on purpose (only the idle LIMIT is
   * cached, for 10 s). The request is checked against the idle limit but never counts as
   * activity: only sign-in and POST /auth/activity move `last_active_at`.
   */
  async validate(req: Request, payload: JwtPayload): Promise<PortalPrincipal> {
    // A mobile agent token is signed with the same secret — it must NOT open the portal API.
    if (
      (payload.role as string) === AGENT_ROLE ||
      !(PORTAL_ROLES as string[]).includes(payload.role)
    ) {
      throw new UnauthorizedException(
        'This token cannot access the factory portal.',
      );
    }
    const id = Number(payload.sub);
    const now = new Date();
    const [user, factory, session, settings] = await Promise.all([
      Number.isInteger(id) ? this.users.findOne({ where: { id } }) : null,
      Number.isInteger(id) ? factoryOf(this.profiles, id) : null,
      typeof payload.sid === 'string' ? this.sessions.find(payload.sid) : null,
      this.security.get(now),
    ]);
    // account, token version, role, factory and temporary password first (their own messages)
    const principal = checkPortalSession(
      user,
      payload,
      req.originalUrl ?? req.url ?? '',
      factory,
      now,
    );
    const verdict = sessionVerdict(
      session && session.userId === id ? session : null,
      settings.portalIdleMinutes,
      now,
    );
    if (verdict.kind === 'ok') return principal;
    if (verdict.kind === 'idle' && session && user) {
      // only the request that ends the session writes the audit row
      if (await this.sessions.end(session.id, 'idle', now)) {
        await this.audit?.record(
          { name: user.name, role: principal.role, sub: user.id },
          {
            action: 'Signed out after inactivity',
            module: 'Administration',
            record: `USR-${String(user.id).padStart(4, '0')} ${user.name ?? ''}`
              .trim()
              .slice(0, 120),
            recordHref: '/admin/users',
            details: `No activity for ${verdict.idleMinutes} minutes; the session was ended`,
          },
        );
      }
    }
    throw sessionRefusal(verdict);
  }
}
