import { IsString, MaxLength, MinLength } from 'class-validator';

export class RequestPasswordResetDto {
  @IsString()
  @MinLength(1)
  @MaxLength(15)
  phone: string;
}
