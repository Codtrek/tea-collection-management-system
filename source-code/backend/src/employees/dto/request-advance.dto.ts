import {
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { INPUT_LIMITS } from '../../common/input-limits';
import { IsMoney, NotBlank } from '../../common/input-rules';

/**
 * EMP-09/10 (request side) — no money moves yet, just a Pending request. The repayment plan
 * (Salary-Advances-Addendum §10): one deduction (default) or monthly installments, given as an
 * amount per month OR a number of months (the server fills in the other).
 */
export class RequestAdvanceDto {
  /** Formatted employee id, e.g. 'EMP-0001'. */
  @IsString()
  @MinLength(1)
  employeeId: string;

  @IsNumber()
  @IsPositive()
  @IsMoney('Amount', INPUT_LIMITS.advanceRs)
  amount: number;

  @IsString()
  @MinLength(1)
  @NotBlank('Reason')
  @MaxLength(500, { message: 'Reason can be at most 500 characters.' })
  reason: string;

  @IsOptional()
  @IsIn(['single', 'installments'])
  repayment?: 'single' | 'installments';

  @IsOptional()
  @IsNumber()
  @IsPositive()
  @IsMoney('Installment', INPUT_LIMITS.advanceRs)
  installmentAmount?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  months?: number;

  /** 'YYYY-MM' — default: next calendar month */
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  startMonth?: string;
}
