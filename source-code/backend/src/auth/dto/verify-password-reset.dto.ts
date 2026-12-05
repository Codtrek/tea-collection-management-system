import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class VerifyPasswordResetDto {
  @IsString()
  @MinLength(1)
  @MaxLength(15)
  phone: string;

  @IsString()
  @Matches(/^\d{6}$/, { message: 'Code must contain exactly 6 digits.' })
  otp: string;
}
