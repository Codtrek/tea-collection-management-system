import { IsIn } from 'class-validator';

export class SetPlatformAdminStatusDto {
  @IsIn(['ACTIVE', 'SUSPENDED'])
  status: 'ACTIVE' | 'SUSPENDED';
}
