import { IsString, Matches } from 'class-validator';

export class RequestPasswordResetOtpDto {
  @IsString()
  @Matches(/^\+?[0-9]{7,15}$/)
  phone: string;
}
