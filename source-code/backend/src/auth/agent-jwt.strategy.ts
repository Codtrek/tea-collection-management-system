import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { InjectRepository } from '@nestjs/typeorm';
import type { Request } from 'express';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { Repository } from 'typeorm';
import { FactoryEmployee } from '../users/factory-employee.entity';
import { User } from '../users/user.entity';
import { checkAgentSession, type AgentPrincipal } from './agent-session';
import { factoryOf } from './factory-of';
import { SecuritySettingsService } from './security-settings';
import type { AgentJwtPayload } from './jwt-payload.interface';

/**
 * Accepts ONLY mobile collection-agent tokens (strategy name: 'jwt-agent'), and re-reads the
 * user and the agent's factory on every request — see `checkAgentSession`. No cache, on purpose.
 */
@Injectable()
export class AgentJwtStrategy extends PassportStrategy(Strategy, 'jwt-agent') {
  constructor(
    configService: ConfigService,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(FactoryEmployee)
    private readonly profiles: Repository<FactoryEmployee>,
    @Optional() private readonly security?: SecuritySettingsService,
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
    payload: AgentJwtPayload,
  ): Promise<AgentPrincipal> {
    const id = Number(payload.sub);
    const now = new Date();
    const [user, factory, settings] = await Promise.all([
      Number.isInteger(id) ? this.users.findOne({ where: { id } }) : null,
      Number.isInteger(id) ? factoryOf(this.profiles, id) : null,
      this.security?.get(now),
    ]);
    return checkAgentSession(
      user,
      payload,
      req.originalUrl ?? req.url ?? '',
      factory,
      settings?.agentSessionDays,
      now,
    );
  }
}
