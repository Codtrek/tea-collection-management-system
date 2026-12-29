import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { RequestItemDto } from './fertilizer-flow.dto';

/* ── Estate app (#222): estate owners and managers ── */

/** One order from the estate app: one request per item. The payment method is the default. */
export class OwnerCreateRequestsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => RequestItemDto)
  items: RequestItemDto[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

/** The owner's rejection of a manager's request: the reason goes to the manager. */
export class OwnerRejectDto {
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason: string;
}

const ESTATE_ID = /^(EST-)?\d{1,9}$/;

export class OwnerEstateQuery {
  @Matches(ESTATE_ID, { message: 'estateId must be like EST-0001.' })
  estateId: string;
}

export class OwnerRequestListQuery {
  @IsOptional()
  @Matches(ESTATE_ID, { message: 'estateId must be like EST-0001.' })
  estateId?: string;

  @IsOptional()
  @IsIn(['true', 'false'])
  waiting?: 'true' | 'false';
}

export class OwnerChargesQuery {
  @IsOptional()
  @Matches(ESTATE_ID, { message: 'estateId must be like EST-0001.' })
  estateId?: string;
}
