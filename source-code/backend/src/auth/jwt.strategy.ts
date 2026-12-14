import { Injectable, UnauthorizedException } from '@nestjs/common';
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
import { factoryOf } from './factory-of';
import { checkPortalSession } from './session-check';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(FactoryEmployee)
    private readonly profiles: Repository<FactoryEmployee>,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: configService.getOrThrow<string>('JWT_SECRET'),
      passReqToCallback: true,
    });
  }

  /**
   * The user row and the user's factory, re-read on every request — see `checkPortalSession`.
   * No cache, on purpose.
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
    const [user, factory] = Number.isInteger(id)
      ? await Promise.all([
          this.users.findOne({ where: { id } }),
          factoryOf(this.profiles, id),
        ])
      : [null, null];
    return checkPortalSession(
      user,
      payload,
      req.originalUrl ?? req.url ?? '',
      factory,
    );
  }
}
