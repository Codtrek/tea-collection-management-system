import { IsString, IsNotEmpty, MaxLength, MinLength } from 'class-validator';

export class ChangeAdminPasswordDto {
  @IsString({ message: 'Current password must be a valid string.' })
  @IsNotEmpty({ message: 'Current password is required.' })
  @MaxLength(72, { message: 'Current password must not exceed 72 characters.' })
  currentPassword: string;

  @IsString({ message: 'New password must be a valid string.' })
  @IsNotEmpty({ message: 'New password is required.' })
  @MinLength(12, {
    message: 'New password must be at least 12 characters long.',
  })
  @MaxLength(72, { message: 'New password must not exceed 72 characters.' })
  newPassword: string;
}
