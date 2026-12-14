import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

const REDIS_CONNECTION_TIMEOUT_MS = 10_000;

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private hasLoggedConnectionError = false;

  readonly client: Redis;

  constructor(config: ConfigService) {
    const url = config.get<string>('REDIS_URL')?.trim();
    if (!url) {
      throw new Error(
        'REDIS_URL is required to initialize RedisService. Set it in the backend environment.',
      );
    }

    this.client = new Redis(url, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      connectTimeout: REDIS_CONNECTION_TIMEOUT_MS,
      retryStrategy: (times) => Math.min(times * 2000, 30_000),
    });

    this.client.on('error', (error: Error) => {
      this.logConnectionError(error);
    });
    this.client.on('ready', () => {
      this.hasLoggedConnectionError = false;
    });
  }

  async onModuleInit(): Promise<void> {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const connectionTimeout = new Promise<never>((_, reject) => {
      timeout = setTimeout(
        () =>
          reject(
            new Error(
              `Redis did not become ready within ${REDIS_CONNECTION_TIMEOUT_MS / 1000} seconds.`,
            ),
          ),
        REDIS_CONNECTION_TIMEOUT_MS,
      );
    });

    try {
      await Promise.race([this.client.connect(), connectionTimeout]);
    } catch (error) {
      this.client.disconnect();
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Redis initialization failed during application startup: ${reason} Check REDIS_URL and ensure Redis is reachable.`,
      );
    } finally {
      if (timeout) {
        clearTimeout(timeout);
      }
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client.status === 'ready') {
      await this.client.quit();
      return;
    }

    this.client.disconnect();
  }

  private logConnectionError(error: Error): void {
    if (this.hasLoggedConnectionError) {
      return;
    }

    this.hasLoggedConnectionError = true;
    this.logger.error(`Redis connection failed: ${error.message}`);
  }
}
