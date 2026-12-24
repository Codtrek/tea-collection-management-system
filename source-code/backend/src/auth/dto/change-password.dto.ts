import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

/** Password change: an agent's first sign-in, or any portal user (incl. a temporary password). */
export class ChangePasswordDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  currentPassword?: string;

  @IsString()
  @MinLength(8, { message: 'The new password must be at least 8 characters' })
  @MaxLength(72) // bcrypt's input limit
  newPassword: string;
}

/**
 * Portal password change (Profile, and the first sign-in after a temporary password). All three
 * fields are required; the match, the password rule and "different from the current one" are
 * checked in `AuthService.changePortalPassword`, so every client gets the same answers.
 */
export class PortalChangePasswordDto {
  @IsString()
  @MinLength(1, { message: 'Enter your current password' })
  @MaxLength(200)
  currentPassword: string;

  @IsString()
  @MaxLength(200)
  newPassword: string;

  @IsString()
  @MaxLength(200)
  confirmPassword: string;
}
