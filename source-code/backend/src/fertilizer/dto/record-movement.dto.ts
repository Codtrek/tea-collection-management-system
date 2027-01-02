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
 * FERT-02/03. Shape-only validation here; the cross-field rules the
 * portal's zod schema enforces client-side (batchId required unless
 * creating a new batch, destination required for Outgoing, quantity vs.
 * batch/remainder limits) are re-checked server-side in
 * `FertilizerService.recordMovement`, same split as Employees' DTOs.
 *
 * `linkedRequest` is optional even for Outgoing — ad-hoc dispatch (no
 * approved request behind it) is allowed alongside request-linked dispatch
 * (resolved 2026-07-27, see PLAN.md).
 */
export class RecordMovementDto {
  @IsIn(['Incoming', 'Outgoing'])
  type: 'Incoming' | 'Outgoing';

  /** Formatted batch id, e.g. 'FB-0001'. Omit on Incoming to create a new batch from the fields below. */
  @IsOptional()
  @IsString()
  batchId?: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @MaxAmount('Quantity', INPUT_LIMITS.stockKg, 'kg')
  quantityKg: number;

  /** a movement that happened: not in the future, not before 2000 */
  @IsPastDate('Date')
  date: string;

  @IsOptional()
  @IsString()
  @MaxLength(INPUT_LIMITS.notesChars, {
    message: `Notes can be at most ${INPUT_LIMITS.notesChars} characters.`,
  })
  notes?: string;

  // Incoming — new batch creation (required together when `batchId` is omitted)
  @IsOptional()
  @IsString()
  @MinLength(1)
  @NotBlank('Item')
  @MaxLength(100, { message: 'Item can be at most 100 characters.' })
  item?: string;

  @IsOptional()
  @IsIn(['Fertilizer', 'Beneficiary'])
  category?: 'Fertilizer' | 'Beneficiary';

  @IsOptional()
  @IsIn(['kg', 'bags'])
  unit?: 'kg' | 'bags';

  @IsOptional()
  @IsString()
  @MaxLength(100, { message: 'Supplier can be at most 100 characters.' })
  supplier?: string;

  /** Incoming: Rs per kg paid — required for every new stock-in (Finance-Reports-Addendum §5). */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @MaxAmount('Unit cost', INPUT_LIMITS.ratePerKg, 'Rs')
  unitCost?: number;

  @IsOptional()
  @IsString()
  @MaxLength(50, { message: 'Lot number can be at most 50 characters.' })
  lotNumber?: string;

  /** must also be after the date received (checked in the service) */
  @IsOptional()
  @IsRealDate('Expiry date')
  expiryDate?: string;

  // Outgoing
  @IsOptional()
  @IsString()
  @MaxLength(100, { message: 'Destination can be at most 100 characters.' })
  destination?: string;

  /** Formatted request id, e.g. 'FR-2026-0140'. */
  @IsOptional()
  @IsString()
  linkedRequest?: string;

  /**
   * Formatted estate id, e.g. 'EST-0001' — for an ad-hoc dispatch that's
   * billable to an estate. `destination` is a free-text label (could be a
   * location, not an estate), so it's never guessed at for billing; when
   * `linkedRequest` is set its estate is used instead and this is ignored.
   */
  @IsOptional()
  @IsString()
  estateId?: string;

  /**
   * Rs./kg — when supplied, a `fertilizer_charges` row is written alongside
   * this dispatch (Estate Owner Lifetime History slice). Omit for dispatches
   * that aren't billed (e.g. free replacement stock).
   */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @MaxAmount('Rate', INPUT_LIMITS.ratePerKg, 'Rs')
  ratePerKg?: number;
}
