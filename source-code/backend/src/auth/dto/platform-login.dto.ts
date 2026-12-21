import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';

export class PlatformLoginDto {
  @IsEmail()
  @MaxLength(120)
  email: string;

  @IsString()
  @MinLength(1)
  password: string;
}
