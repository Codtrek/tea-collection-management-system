import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Not, Repository } from 'typeorm';
import {
  PortalSessionEntity,
  type PortalSessionEndReason,
} from './portal-session.entity';

/** Store for `portal_sessions`; the rules live in `portal-session.ts`. */
@Injectable()
export class PortalSessionService {
  constructor(
    @InjectRepository(PortalSessionEntity)
    private readonly repo: Repository<PortalSessionEntity>,
  ) {}

  /** A new session at sign-in; its id goes into the token as `sid`. */
  async start(userId: number, now: Date = new Date()): Promise<string> {
    const id = randomUUID();
    await this.repo.insert({
      id,
      userId,
      createdAt: now,
      lastActiveAt: now,
      endedAt: null,
      endReason: null,
    });
    return id;
  }

  find(id: string): Promise<PortalSessionEntity | null> {
    return this.repo.findOne({ where: { id } });
  }

  /** User activity (the heartbeat). An ended session is never revived. */
  async touch(id: string, now: Date = new Date()): Promise<void> {
    await this.repo.update({ id, endedAt: IsNull() }, { lastActiveAt: now });
  }

  /** Ends one open session. True only for the call that ended it, so its audit row is written once. */
  async end(
    id: string,
    reason: PortalSessionEndReason,
    now: Date = new Date(),
  ): Promise<boolean> {
    const res = await this.repo.update(
      { id, endedAt: IsNull() },
      { endedAt: now, endReason: reason },
    );
    return (res.affected ?? 0) > 0;
  }

  /** Ends every open session of a login, except `keep` (the one that is changing its password). */
  async endAllForUser(
    userId: number,
    reason: PortalSessionEndReason,
    now: Date = new Date(),
    keep?: string,
  ): Promise<void> {
    await this.repo.update(
      keep
        ? { userId, endedAt: IsNull(), id: Not(keep) }
        : { userId, endedAt: IsNull() },
      { endedAt: now, endReason: reason },
    );
  }
}
