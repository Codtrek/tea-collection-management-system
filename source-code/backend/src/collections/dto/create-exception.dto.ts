import {
  IsInt,
  IsNumber,
  IsPositive,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { INPUT_LIMITS } from '../../common/input-limits';
import { IsPastDate, MaxAmount, NotBlank } from '../../common/input-rules';

/**
 * COL-02 exception entry, estate-first. The client sends only the estate it picked;
 * the server derives the route from the estate and today's agent from the route
 * resolver (so a cover is honoured). Display values are never trusted from the client.
 */
export class CreateExceptionDto {
  /** `estates.id` */
  @IsInt()
  estateId: number;

  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @MaxAmount('Weight', INPUT_LIMITS.weightKg, 'kg')
  reportedWeight: number;

  /** a collection that happened: not in the future, not before 2000 */
  @IsPastDate('Date')
  date: string;

  @IsString()
  @MinLength(1)
  @NotBlank('Reason')
  @MaxLength(500, { message: 'Reason can be at most 500 characters.' })
  reason: string;
}
