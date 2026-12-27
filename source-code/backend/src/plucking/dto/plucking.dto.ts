import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** A plucker: a name and, if the manager has it, a phone number. No login, NIC or birth date. */
export class AddWorkerDto {
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name!: string;

  @IsOptional()
  @Transform(trim)
  @Matches(/^\+?[0-9 ]{7,20}$/, {
    message: 'contactNumber must be a phone number.',
  })
  contactNumber?: string | null;
}

export class UpdateWorkerDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @Transform(trim)
  @Matches(/^\+?[0-9 ]{7,20}$/, {
    message: 'contactNumber must be a phone number.',
  })
  contactNumber?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

/** One weighing. Several per worker per day are allowed. */
export class AddPluckingRecordDto {
  @IsInt()
  @Min(1)
  @Max(2147483647)
  workerId!: number;

  /** Defaults to today (Asia/Colombo). */
  @IsOptional()
  @Matches(DATE, { message: 'date must be YYYY-MM-DD.' })
  date?: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(200)
  weightKg!: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string | null;
}

/** An edit needs a reason; it is kept in the record's history. */
export class EditPluckingRecordDto {
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(200)
  weightKg?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string | null;

  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

/** A delete, a return: the reason is required and kept. */
export class ReasonDto {
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

export class RecordRangeQuery {
  @IsOptional()
  @Matches(DATE, { message: 'from must be YYYY-MM-DD.' })
  from?: string;

  @IsOptional()
  @Matches(DATE, { message: 'to must be YYYY-MM-DD.' })
  to?: string;
}

export class DayQuery {
  @Matches(DATE, { message: 'date must be YYYY-MM-DD.' })
  date!: string;
}

export class SubmitReportDto {
  @Matches(DATE, { message: 'date must be YYYY-MM-DD.' })
  date!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string | null;
}

export class ResubmitReportDto {
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string | null;
}

export class ReportListQuery {
  @IsOptional()
  @IsIn(['submitted', 'returned', 'reviewed'])
  status?: 'submitted' | 'returned' | 'reviewed';
}
