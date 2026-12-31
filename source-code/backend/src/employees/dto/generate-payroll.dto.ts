import { IsString, Matches } from 'class-validator';
import {
  PERIOD_LABEL_MESSAGE,
  PERIOD_LABEL_PATTERN,
} from '../../reports/reports-map';

/** EMP-11 — aggregates attendance × rates into Pending payroll rows for the period. */
export class GeneratePayrollDto {
  /**
   * e.g. 'July 2026' — matches `employee_attendance` rows whose month/year fall in this period.
   * Any other spelling ('2026-07', 'Jul 2026') is a 400 (`PERIOD_LABEL_PATTERN`).
   */
  @IsString()
  @Matches(PERIOD_LABEL_PATTERN, { message: PERIOD_LABEL_MESSAGE })
  period: string;
}
