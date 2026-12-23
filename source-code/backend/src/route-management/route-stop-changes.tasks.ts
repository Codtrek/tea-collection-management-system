import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { RouteStopChangeService } from './route-stop-change.service';

/** Applies stop changes that waited for the next day (Routes-Addendum §4). */
@Injectable()
export class RouteStopChangesTasks {
  private readonly logger = new Logger(RouteStopChangesTasks.name);

  constructor(private readonly stops: RouteStopChangeService) {}

  @Cron('* * * * *')
  async applyDue(): Promise<void> {
    try {
      const applied = await this.stops.applyDue();
      if (applied > 0) {
        this.logger.log(`Applied ${applied} scheduled route stop change(s).`);
      }
    } catch (err) {
      this.logger.warn(
        `Route stop change sweep failed: ${(err as Error).message}`,
      );
    }
  }
}
