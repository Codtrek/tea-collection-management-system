import {
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

export class CollectionRequestDto {
  @IsInt()
  @Min(1)
  @Max(2147483647)
  estateId!: number;

  /** Which approved factory collects. Needed only when the estate supplies more than one. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2147483647)
  factoryId?: number;

  /** The owner's estimate of the leaf waiting, in kg. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(99999999.99)
  teaWeightKg?: number;

  @IsOptional()
  @IsString()
  notes?: string | null;
}
