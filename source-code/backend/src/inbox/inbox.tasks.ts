import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InboxService } from './inbox.service';

/**
 * Kept apart from the service because `@nestjs/schedule` is ESM-only and Jest can't load it
 * (same split as collections/grading-notification.tasks.ts). The logic under test is `purgeOld()`.
 */
@Injectable()
export class InboxTasks {
  private readonly logger = new Logger(InboxTasks.name);

  constructor(private readonly inbox: InboxService) {}

  /** Daily at 03:30: inbox items older than 90 days go. Safe on several instances. */
  @Cron('30 3 * * *')
  async purge(): Promise<void> {
    try {
      const n = await this.inbox.purgeOld();
      if (n > 0)
        this.logger.log(`Deleted ${n} inbox item(s) older than 90 days.`);
    } catch (err) {
      this.logger.warn(`Inbox clean-up failed: ${(err as Error).message}`);
    }
  }
}
