import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';

const HIBP_RANGE_URL = 'https://api.pwnedpasswords.com/range/';
const HIBP_TIMEOUT_MS = 3_000;
const BREACHED_PASSWORD_MESSAGE =
  'This password has appeared in a known data breach. Please choose a different password.';

@Injectable()
export class PwnedPasswordsService {
  private readonly logger = new Logger(PwnedPasswordsService.name);

  async assertNotPwned(password: string): Promise<void> {
    const digest = createHash('sha1')
      .update(password, 'utf8')
      .digest('hex')
      .toUpperCase();
    const prefix = digest.slice(0, 5);
    const suffix = digest.slice(5);

    let response: Response;
    try {
      response = await fetch(`${HIBP_RANGE_URL}${prefix}`, {
        method: 'GET',
        headers: { 'Add-Padding': 'true' },
        signal: AbortSignal.timeout(HIBP_TIMEOUT_MS),
      });
      if (!response.ok) {
        this.logger.warn(
          `HIBP password check returned HTTP ${response.status}; allowing password change.`,
        );
        return;
      }

      const body = await response.text();
      const isBreached = body.split(/\r?\n/).some((line) => {
        const separator = line.indexOf(':');
        if (separator < 0) return false;
        const returnedSuffix = line.slice(0, separator).trim().toUpperCase();
        const count = Number(line.slice(separator + 1).trim());
        return returnedSuffix === suffix && Number.isFinite(count) && count > 0;
      });

      if (isBreached) {
        throw new BadRequestException(BREACHED_PASSWORD_MESSAGE);
      }
    } catch (error) {
      if (error instanceof BadRequestException) throw error;

      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `HIBP password check failed (${message}); allowing password change.`,
      );
    }
  }
}
