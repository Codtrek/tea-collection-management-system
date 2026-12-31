import { Type } from 'class-transformer';
import {
  IsArray,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  PERIOD_LABEL_MESSAGE,
  PERIOD_LABEL_PATTERN,
} from '../../reports/reports-map';

/** A bank-paid employee with no bank details, left out of this run — the reason is required. */
export class PayrollExclusionDto {
  /** 'EMP-0007' */
  @IsString()
  employeeId: string;

  @IsString()
  @MinLength(1)
  @MaxLength(300)
  reason: string;
}

/**
 * EMP-12 — processes every currently-Pending payroll row (optionally scoped
 * to one period), mirroring Estates' single "Process N Settlements" action —
 * there's no per-row targeting in the portal UI. A bank-paid employee with no
 * bank details blocks the run unless they're listed in `exclusions` with a reason.
 */
export class ProcessPayrollDto {
  /** 'November 2026'; left out = every Pending row. Any other spelling is a 400. */
  @IsOptional()
  @IsString()
  @Matches(PERIOD_LABEL_PATTERN, { message: PERIOD_LABEL_MESSAGE })
  period?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PayrollExclusionDto)
  exclusions?: PayrollExclusionDto[];
}
