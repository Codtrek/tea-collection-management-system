import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';

/** 'EST-0001' or '1', as the estate app's fertilizer routes take it. */
const ESTATE_ID = /^(EST-)?\d{1,9}$/;

/**
 * An estate owner's complaint. The description is checked by the service (required, at least 3
 * characters), so a missing one answers with the code DESCRIPTION_REQUIRED like the other refusals.
 */
export class OwnerRaiseComplaintDto {
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;
}

export class OwnerComplaintListQuery {
  @IsOptional()
  @Matches(ESTATE_ID, { message: 'estateId must be like EST-0001.' })
  estateId?: string;

  @IsOptional()
  @IsIn(['open', 'acknowledged', 'resolved', 'unresolved'])
  status?: 'open' | 'acknowledged' | 'resolved' | 'unresolved';
}

export class OwnerDeliveriesQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;
}
