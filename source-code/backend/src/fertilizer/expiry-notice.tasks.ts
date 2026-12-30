import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ExpiryNoticeService } from './expiry-notice.service';

/**
 * Kept apart from the service because `@nestjs/schedule` is ESM-only and Jest can't load it
 * (same split as fertilizer-notification.tasks.ts). The logic under test is `sweep()`.
 */
@Injectable()
export class ExpiryNoticeTasks {
  private readonly logger = new Logger(ExpiryNoticeTasks.name);

  constructor(private readonly service: ExpiryNoticeService) {}

  /** Every hour at :15 — a batch that comes close to expiry is noticed within the hour. */
  @Cron('15 * * * *')
  async tick(): Promise<void> {
    try {
      const n = await this.service.sweep();
      if (n > 0) this.logger.log(`Sent ${n} batch expiry notice(s).`);
    } catch (err) {
      this.logger.warn(
        `Batch expiry notice sweep failed: ${(err as Error).message}`,
      );
    }
  }
}
