import { IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { Match } from './match.decorator';

export class ConfirmPasswordResetDto {
  @IsString()
  @MinLength(1)
  @MaxLength(15)
  phone: string;

  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  resetToken: string;

  @IsString()
  @MinLength(8, { message: 'The new password must be at least 8 characters.' })
  @MaxLength(72)
  newPassword: string;

  @IsString()
  @Match('newPassword', {
    message: 'Confirm password should match the new password.',
  })
  confirmPassword: string;
}
