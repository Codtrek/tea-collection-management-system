import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { randomUUID } from 'node:crypto';
import { RedisService } from '../redis/redis.service';
import { AdminPasswordRotationService } from './admin-password-rotation.service';

const LOCK_KEY = 'harboost:admin-auth:password-rotation:v1';
const LOCK_TTL_SECONDS = 23 * 60 * 60;
const RELEASE_LOCK_SCRIPT =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

@Injectable()
export class AdminPasswordRotationTasks {
  private readonly logger = new Logger(AdminPasswordRotationTasks.name);

  constructor(
    private readonly rotation: AdminPasswordRotationService,
    private readonly redis: RedisService,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT)
  async runDaily(): Promise<void> {
    const token = randomUUID();
    let acquired = false;
    try {
      acquired =
        (await this.redis.client.set(
          LOCK_KEY,
          token,
          'EX',
          LOCK_TTL_SECONDS,
          'NX',
        )) === 'OK';
      if (!acquired) return;

      const result = await this.rotation.run();
      if (result.expired || result.warned) {
        this.logger.log(
          `Admin password rotation sweep completed: expired=${result.expired}, warned=${result.warned}.`,
        );
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Admin password rotation sweep failed: ${message}`);
    } finally {
      if (acquired) {
        try {
          await this.redis.client.eval(
            RELEASE_LOCK_SCRIPT,
            1,
            LOCK_KEY,
            token,
          );
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          this.logger.warn(`Could not release password rotation lock: ${message}`);
        }
      }
    }
  }
}
