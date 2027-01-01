import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import type { PaymentMethod } from '../fertilizer-map';
import { RequestItemDto } from './fertilizer-flow.dto';
import { SUPPLY_ITEM_KINDS, type SupplyItemKind } from '../supply-item-rules';

const PAYMENT_METHODS: PaymentMethod[] = ['deduct', 'cash', 'bank'];

/* ── Estate app (#222): estate owners and managers ── */

/** One order from the estate app: one request per item, all with one payment method. */
export class OwnerCreateRequestsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => RequestItemDto)
  items: RequestItemDto[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  /** The owner's choice; a manager can't send one. None = deduct from the tea payment. */
  @IsOptional()
  @IsIn(PAYMENT_METHODS)
  paymentMethod?: PaymentMethod;
}

/** The owner's approval of a manager's request, optionally choosing the payment method. */
export class OwnerApproveDto {
  @IsOptional()
  @IsIn(PAYMENT_METHODS)
  paymentMethod?: PaymentMethod;
}

/** The owner's rejection of a manager's request: the reason goes to the manager. */
export class OwnerRejectDto {
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason: string;
}

const ESTATE_ID = /^(EST-)?\d{1,9}$/;

export class OwnerEstateQuery {
  @Matches(ESTATE_ID, { message: 'estateId must be like EST-0001.' })
  estateId: string;
}

/** The price list (#222), optionally one kind of item only (#192 PR 2). */
export class OwnerPricesQuery extends OwnerEstateQuery {
  @IsOptional()
  @IsIn(SUPPLY_ITEM_KINDS, {
    message: 'kind must be Fertilizer or Beneficiary.',
  })
  kind?: SupplyItemKind;
}

export class OwnerRequestListQuery {
  @IsOptional()
  @Matches(ESTATE_ID, { message: 'estateId must be like EST-0001.' })
  estateId?: string;

  @IsOptional()
  @IsIn(['true', 'false'])
  waiting?: 'true' | 'false';
}

export class OwnerChargesQuery {
  @IsOptional()
  @Matches(ESTATE_ID, { message: 'estateId must be like EST-0001.' })
  estateId?: string;
}
