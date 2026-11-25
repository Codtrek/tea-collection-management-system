import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  ForeignKey,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { User } from '../users/user.entity';

export const PASSWORD_RESET_OTP_PURPOSE = 'PASSWORD_RESET';

@Entity('otp_verifications')
@Check('otp_verifications_attempt_count_check', '"attempt_count" >= 0')
@Index('uq_otp_verifications_active_user_purpose', ['userId', 'purpose'], {
  unique: true,
  where: '"is_active" = true',
})
export class OtpVerification {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'user_id', type: 'integer' })
  @ForeignKey(() => User, {
    name: 'otp_verifications_user_id_fkey',
    onDelete: 'CASCADE',
  })
  userId: number;

  @Column({ name: 'otp_hash', type: 'varchar', length: 255 })
  otpHash: string;

  @Column({ type: 'varchar', length: 40 })
  purpose: string;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt: Date;

  @Column({ name: 'attempt_count', type: 'integer', default: 0 })
  attemptCount: number;

  @Column({ name: 'is_used', type: 'boolean', default: false })
  isUsed: boolean;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
