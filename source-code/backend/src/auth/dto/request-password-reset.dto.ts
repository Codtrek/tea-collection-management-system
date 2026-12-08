import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class RequestPasswordResetDto {
  @IsString()
  @MinLength(1)
  @MaxLength(15)
  phone: string;

  @IsString()
  @Matches(/^\s*(?:\d{9}[VX]|\d{12})\s*$/i, {
    message: 'NIC must be a valid old or new Sri Lankan NIC number',
  })
  nic: string;
}
