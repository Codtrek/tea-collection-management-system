import { IsNumber, IsPositive, IsString } from 'class-validator';
import { INPUT_LIMITS } from '../../common/input-limits';
import { IsCalendarDate, MaxAmount } from '../../common/input-rules';

/**
 * COL-04 edit form: ESTATE weight and date only. Estate/route are never editable, and
 * grade is never editable here — grading is factory-side via PUT /collections/:id/grade-lines.
 */
export class UpdateCollectionDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @MaxAmount('Weight', INPUT_LIMITS.weightKg, 'kg')
  weightKg: number;

  /** a changed date must also be in the past and from 2000 (checked in the service) */
  @IsString()
  @IsCalendarDate('Date')
  date: string;
}
