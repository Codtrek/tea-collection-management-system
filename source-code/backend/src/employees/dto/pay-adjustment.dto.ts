import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
  ValidateBy,
} from 'class-validator';
import { INPUT_LIMITS } from '../../common/input-limits';

/** Administration-Addendum §8 — who, the change, from when (preview and prepare). */
export class PayAdjustmentDto {
  @IsIn(['all', 'role', 'employees'])
  scope: 'all' | 'role' | 'employees';

  /** scope = role */
  @IsOptional()
  @IsString()
  role?: string;

  /** scope = employees: 'EMP-0002' ids */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  employeeIds?: string[];

  @IsIn(['increase', 'decrease'])
  direction: 'increase' | 'decrease';

  @IsIn(['percent', 'amount'])
  kind: 'percent' | 'amount';

  /** % (at most 100 in one change) or Rs per hour (at most 100% of each rate: `preview`) */
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @ValidateBy({
    name: 'payChangePct',
    validator: {
      validate: (value: unknown, args) =>
        (args?.object as PayAdjustmentDto).kind !== 'percent' ||
        typeof value !== 'number' ||
        value <= INPUT_LIMITS.payChangePct,
      defaultMessage: () =>
        `A pay change can be at most ${INPUT_LIMITS.payChangePct}% in one change.`,
    },
  })
  amount: number;

  @IsIn([0, 10, 50])
  rounding: 0 | 10 | 50;

  @IsDateString()
  effectiveDate: string;

  /** prepare only */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  /** a decrease: the employees' written agreement has been obtained */
  @IsOptional()
  @IsBoolean()
  decreaseAgreement?: boolean;
}

export class PayAdjustmentDecisionDto {
  @IsIn(['approve', 'reject'])
  decision: 'approve' | 'reject';

  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason?: string;
}
