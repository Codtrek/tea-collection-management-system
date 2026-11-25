import {
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { createHmac, randomInt } from 'node:crypto';
import { DataSource, Repository } from 'typeorm';
import { AgentDirectoryService } from '../dispatch/agent-directory.service';
import { User } from '../users/user.entity';
import { UsersService } from '../users/users.service';
import { OtpDeliveryService } from './otp-delivery.service';
import {
  OtpVerification,
  PASSWORD_RESET_OTP_PURPOSE,
} from './otp-verification.entity';

const NO_ELIGIBLE_ACCOUNT = 'No existing account found for this mobile number.';

@Injectable()
export class OtpRequestService {
  constructor(
    private readonly usersService: UsersService,
    private readonly agentDirectory: AgentDirectoryService,
    private readonly delivery: OtpDeliveryService,
    private readonly config: ConfigService,
    private readonly dataSource: DataSource,
    @InjectRepository(OtpVerification)
    private readonly otpRepository: Repository<OtpVerification>,
  ) {}

  async requestPasswordResetOtp(phone: string): Promise<{ message: string }> {
    const user = await this.usersService.findByPhone(phone.trim());
    if (!user || !(await this.isEligibleActiveAccount(user))) {
      throw new NotFoundException(NO_ELIGIBLE_ACCOUNT);
    }

    const expirySeconds = this.getExpirySeconds();
    const otp = randomInt(0, 1_000_000).toString().padStart(6, '0');
    const otpHash = this.hashOtp(user.id, otp);
    const expiresAt = new Date(Date.now() + expirySeconds * 1000);

    const verification = await this.dataSource.transaction(async (manager) => {
      const currentUser = await manager.findOne(User, {
        where: { id: user.id },
        lock: { mode: 'pessimistic_write' },
      });
      if (
        !currentUser ||
        currentUser.status !== 'active' ||
        currentUser.role !== user.role
      ) {
        throw new NotFoundException(NO_ELIGIBLE_ACCOUNT);
      }

      await manager.update(
        OtpVerification,
        {
          userId: user.id,
          purpose: PASSWORD_RESET_OTP_PURPOSE,
          isActive: true,
        },
        { isActive: false },
      );

      return manager.save(
        OtpVerification,
        manager.create(OtpVerification, {
          userId: user.id,
          otpHash,
          purpose: PASSWORD_RESET_OTP_PURPOSE,
          expiresAt,
          attemptCount: 0,
          isUsed: false,
          isActive: true,
        }),
      );
    });

    try {
      await this.delivery.sendPasswordResetOtp(user.phone, otp, expirySeconds);
    } catch (error) {
      await this.otpRepository.update(
        { id: verification.id },
        { isActive: false },
      );
      throw error;
    }

    return { message: 'If eligible, a password reset OTP has been sent.' };
  }

  private async isEligibleActiveAccount(user: User): Promise<boolean> {
    if (user.status !== 'active') return false;

    switch (user.role) {
      case 'collection_agent':
        return (await this.agentDirectory.byUserId(user.id)) !== null;
      case 'estate_owner':
        return this.usersService.hasEstateOwnerProfile(user.id);
      case 'estate_manager':
        return this.usersService.hasActiveEstateManagerProfile(user.id);
      default:
        return false;
    }
  }

  private getExpirySeconds(): number {
    const configured = this.config.get<string>('OTP_EXPIRY_SECONDS');
    const seconds = configured === undefined ? 300 : Number(configured);
    if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 3600) {
      throw new InternalServerErrorException(
        'OTP_EXPIRY_SECONDS must be an integer between 1 and 3600.',
      );
    }
    return seconds;
  }

  private hashOtp(userId: number, otp: string): string {
    const secret =
      this.config.get<string>('OTP_HASH_SECRET') ??
      this.config.getOrThrow<string>('JWT_SECRET');
    return createHmac('sha256', secret)
      .update(`${userId}:${PASSWORD_RESET_OTP_PURPOSE}:${otp}`)
      .digest('hex');
  }
}
