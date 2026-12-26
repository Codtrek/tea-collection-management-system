import { IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * PATCH /auth/me (Profile). Only the contact email can be edited by the user; blank or null
 * removes it. Any other field (a user id, a name, a role) is stripped by the global whitelist.
 */
export class UpdateProfileDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  email?: string | null;
}
