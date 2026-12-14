import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { RedisService } from '../redis/redis.service';

export interface CachedPosition {
  lat: number;
  lng: number;
  /** device time of the fix, ISO */
  recordedAt: string;
  source: 'ping' | 'checkin';
  /** metres, when the device reported it */
  accuracyM?: number | null;
}

const KEY = (agentId: number) => `agent:pos:${agentId}`;
/** Positions are only meaningful within a shift; 12h comfortably covers one. */
const TTL_SECONDS = 12 * 60 * 60;

/**
 * Latest-position cache. Redis when reachable; otherwise an in-process map, so a
 * missing Redis degrades (single instance only) instead of breaking the board.
 * Postgres (`agent_location_pings`) remains the durable history either way.
 */
@Injectable()
export class PositionCacheService {
  private readonly logger = new Logger(PositionCacheService.name);
  private readonly memory = new Map<number, CachedPosition>();
  private warned = false;
  private readonly redisClient: RedisService['client'] | null;

  constructor(
    @Inject(RedisService)
    redisService: RedisService | Pick<ConfigService, 'get'>,
  ) {
    this.redisClient = 'client' in redisService ? redisService.client : null;
  }

  /** Stores the fix only if it is newer than what is cached (batches arrive out of order). */
  async setLatest(agentId: number, pos: CachedPosition): Promise<void> {
    const current = await this.getLatest(agentId);
    if (current && current.recordedAt >= pos.recordedAt) return;
    this.memory.set(agentId, pos);
    if (!this.redisClient) return;
    try {
      await this.redisClient.set(
        KEY(agentId),
        JSON.stringify(pos),
        'EX',
        TTL_SECONDS,
      );
    } catch (err) {
      this.warnOnce((err as Error).message);
    }
  }

  async getLatest(agentId: number): Promise<CachedPosition | null> {
    if (this.redisClient) {
      try {
        const raw = await this.redisClient.get(KEY(agentId));
        if (raw) return JSON.parse(raw) as CachedPosition;
      } catch (err) {
        this.warnOnce((err as Error).message);
      }
    }
    return this.memory.get(agentId) ?? null;
  }

  private warnOnce(message: string): void {
    if (this.warned) return;
    this.warned = true;
    this.logger.warn(
      `Redis unavailable (${message}) — using the in-process position cache; board falls back to Postgres history.`,
    );
  }
}
