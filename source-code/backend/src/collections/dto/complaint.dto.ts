import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** A weight complaint raised by a person: what is wrong with the weight. */
export class RaiseComplaintDto {
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  description: string;
}

/** Resolving needs a note: what was found and done. */
export class ResolveComplaintDto {
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  note: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class ListComplaintsDto {
  @IsOptional()
  @IsIn(['weight', 'fertilizer'])
  type?: 'weight' | 'fertilizer';

  @IsOptional()
  @IsIn(['open', 'acknowledged', 'resolved', 'unresolved'])
  status?: 'open' | 'acknowledged' | 'resolved' | 'unresolved';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  estateId?: number;

  @IsOptional()
  @Matches(DAY)
  from?: string;

  @IsOptional()
  @Matches(DAY)
  to?: string;
}
