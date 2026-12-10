import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsString,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';

export class RequestMembershipDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  factoryId: number;
}

export class ApproveMembershipDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  routeId: number;

  @IsString()
  @MaxLength(20)
  supplierNo: string;

  @IsIn(['bank', 'cash'])
  payoutMethod: 'bank' | 'cash';
}

export class MembershipReasonDto {
  @IsString()
  @Matches(/\S/, { message: 'Give a reason.' })
  @MaxLength(500)
  reason: string;
}
