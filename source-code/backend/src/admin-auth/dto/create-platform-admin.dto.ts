import {
  IsEmail,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreatePlatformAdminDto {
  @IsString()
  @MinLength(1)
  @MaxLength(32)
  name: string;

  @IsEmail()
  @MaxLength(120)
  email: string;

  @IsString()
  @MinLength(1)
  @MaxLength(15)
  phone: string;

  @IsOptional()
  @IsString()
  @MaxLength(12)
  nic?: string | null;
}
