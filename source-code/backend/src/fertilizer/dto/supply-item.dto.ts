import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { SUPPLY_ITEM_KINDS, SUPPLY_ITEM_UNITS } from '../supply-item-rules';

/** #192 — a new item on Fertilizer → Items. The category is checked against the kind in the service. */
export class CreateSupplyItemDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name: string;

  @IsIn(SUPPLY_ITEM_KINDS)
  kind: 'Fertilizer' | 'Beneficiary';

  @IsOptional()
  @IsString()
  @MaxLength(30)
  category?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  @IsIn(SUPPLY_ITEM_UNITS)
  unit: 'kg' | 'bags';
}

/** A change to an item. Only the fields sent change; `active: false` deactivates it. */
export class UpdateSupplyItemDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsIn(SUPPLY_ITEM_KINDS)
  kind?: 'Fertilizer' | 'Beneficiary';

  @IsOptional()
  @IsString()
  @MaxLength(30)
  category?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  @IsOptional()
  @IsIn(SUPPLY_ITEM_UNITS)
  unit?: 'kg' | 'bags';

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}
