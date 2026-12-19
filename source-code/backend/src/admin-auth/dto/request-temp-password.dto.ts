import { IsEmail, MaxLength } from 'class-validator';

export class RequestTempPasswordDto {
  @IsEmail()
  @MaxLength(120)
  email: string;
}
