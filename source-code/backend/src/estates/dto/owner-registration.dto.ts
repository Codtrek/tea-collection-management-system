import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsPhoneNumber,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { NIC_PATTERN } from '../owner-registration-rules';

export class RegistrationListQueryDto {
  @IsOptional()
  @IsIn(['pending', 'rejected', 'verified'])
  status?: 'pending' | 'rejected' | 'verified';
}

/** Reject / release: the reason is required and goes to the audit log. */
export class RegistrationReasonDto {
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  @MaxLength(500)
  reason: string;
}

/** Correct details before verifying (e.g. a mistyped NIC). Only the given fields change. */
export class CorrectRegistrationDto extends RegistrationReasonDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(32) // users.name VARCHAR(32)
  name?: string;

  @IsOptional()
  @IsPhoneNumber('LK')
  phone?: string;

  @IsOptional()
  @Matches(NIC_PATTERN, {
    message: 'NIC must be a valid old or new Sri Lankan NIC number',
  })
  nic?: string;
}
