import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { BANK_FILE_FORMATS, type BankFileFormat } from '../bank-file-layout';
import {
  LEAVE_OUT_REASONS,
  MONTH_PATTERN,
  PAYEE_TYPES,
  type LeaveOutReason,
  type PayeeType,
} from '../bank-file-rules';

const trim = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );

const MONTH_MESSAGE = 'month must be a month, like 2026-11.';

/** Which payments: one payee type and one month. */
export class BankFileScopeDto {
  @IsIn(PAYEE_TYPES)
  type: PayeeType;

  @Matches(MONTH_PATTERN, { message: MONTH_MESSAGE })
  month: string;
}

export class CreateBankFileDto extends BankFileScopeDto {
  /** The count and total the screen showed: if they changed since, nothing is created. */
  @IsInt()
  @Min(1)
  expectedCount: number;

  @IsNumber({ maxDecimalPlaces: 2 })
  expectedTotal: number;
}

export class DownloadBankFileDto {
  @IsIn(BANK_FILE_FORMATS)
  format: BankFileFormat;
}

/** One payment. */
class PaymentDto {
  @IsIn(PAYEE_TYPES)
  type: PayeeType;

  /** the settlement's or payroll row's id */
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  id: string;
}

export class AddByHandDto extends PaymentDto {
  @trim()
  @IsString()
  @IsNotEmpty({ message: 'Please say why it has to be paid by bank.' })
  @MaxLength(300)
  reason: string;
}

export class LeaveOutDto extends PaymentDto {
  @IsIn(LEAVE_OUT_REASONS)
  reason: LeaveOutReason;

  @IsOptional()
  @trim()
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class BankFileReasonDto {
  @trim()
  @IsString()
  @IsNotEmpty({ message: 'Please give a reason.' })
  @MaxLength(500)
  reason: string;
}

export class SetStartMonthDto {
  @Matches(MONTH_PATTERN, {
    message: 'startMonth must be a month, like 2026-11.',
  })
  startMonth: string;

  /** required when the start month moves earlier */
  @IsOptional()
  @trim()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
