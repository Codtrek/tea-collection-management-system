import {
  IsIn,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { INPUT_LIMITS } from '../../common/input-limits';
import {
  IsPastDate,
  IsRealDate,
  MaxAmount,
  NotBlank,
} from '../../common/input-rules';

/**
 * FERT-01/03 — a new stock lot. Reached two ways: directly (this DTO), or
 * implicitly via `POST /fertilizer/movements` with an Incoming movement and
 * no `batchId` (the "+ New batch" path in `StockMovementEntryPage`) — both
 * go through `FertilizerService.createBatch`.
 */
export class CreateBatchDto {
  /** the name of an active item of the factory (Fertilizer → Items) */
  @IsString()
  @MinLength(1)
  @NotBlank('Item')
  @MaxLength(100, { message: 'Item can be at most 100 characters.' })
  item: string;

  /**
   * Ignored since #192: the batch takes the category of its item (Fertilizer → Items). Still
   * accepted so older clients that send it keep working.
   */
  @IsOptional()
  @IsIn(['Fertilizer', 'Beneficiary'])
  category?: 'Fertilizer' | 'Beneficiary';

  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @MaxAmount('Quantity', INPUT_LIMITS.stockKg, 'kg')
  quantityKg: number;

  @IsIn(['kg', 'bags'])
  unit: 'kg' | 'bags';

  /** a batch already received: not in the future, not before 2000 */
  @IsPastDate('Received date')
  receivedDate: string;

  /** must also be after the received date (checked in the service) */
  @IsRealDate('Expiry date')
  expiryDate: string;

  @IsOptional()
  @IsString()
  @MaxLength(100, {
    message: 'Storage location can be at most 100 characters.',
  })
  location?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100, { message: 'Supplier can be at most 100 characters.' })
  supplier?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50, { message: 'Lot number can be at most 50 characters.' })
  lotNumber?: string;

  @IsOptional()
  @IsString()
  @MaxLength(INPUT_LIMITS.notesChars, {
    message: `Quality notes can be at most ${INPUT_LIMITS.notesChars} characters.`,
  })
  qualityNotes?: string;
}
