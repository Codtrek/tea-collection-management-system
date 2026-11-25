import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class OtpDeliveryService {
  private readonly logger = new Logger(OtpDeliveryService.name);

  constructor(private readonly config: ConfigService) {}

  async sendPasswordResetOtp(
    phone: string,
    otp: string,
    expirySeconds: number,
  ): Promise<void> {
    const environment = this.config.get<string>('NODE_ENV', 'development');
    const logToConsole =
      environment !== 'production' &&
      this.config.get<string>('OTP_LOG_TO_CONSOLE') === 'true';

    if (logToConsole) {
      this.logger.warn(
        `Development password-reset OTP for ***${phone.slice(-4)}: ${otp} (expires in ${expirySeconds} seconds)`,
      );
      return;
    }

    const endpoint = this.config.get<string>('OTP_SMS_ENDPOINT');
    const apiKey = this.config.get<string>('OTP_SMS_API_KEY');
    if (!endpoint || !apiKey) {
      throw new ServiceUnavailableException('OTP delivery is not configured.');
    }

    let url: URL;
    try {
      url = new URL(endpoint);
    } catch {
      throw new ServiceUnavailableException(
        'OTP SMS endpoint configuration is invalid.',
      );
    }
    if (environment === 'production' && url.protocol !== 'https:') {
      throw new ServiceUnavailableException(
        'OTP SMS endpoint must use HTTPS in production.',
      );
    }

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          to: phone,
          message: `Your password reset code is ${otp}. It expires in ${Math.ceil(expirySeconds / 60)} minutes.`,
          ...(this.config.get<string>('OTP_SMS_SENDER_ID')
            ? { senderId: this.config.get<string>('OTP_SMS_SENDER_ID') }
            : {}),
        }),
        signal: AbortSignal.timeout(10_000),
      });
    } catch (error) {
      throw new ServiceUnavailableException(
        'OTP SMS delivery failed. Please try again later.',
        { cause: error },
      );
    }

    if (!response.ok) {
      throw new ServiceUnavailableException(
        'OTP SMS delivery failed. Please try again later.',
      );
    }
  }
}
