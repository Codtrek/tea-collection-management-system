import { Type } from 'class-transformer';
import {
  IsBoolean,
  Equals,
  IsNumber,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CollectCollectionRequestDto {
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(99999999.99)
  weightKg!: number;

  @IsBoolean()
  @Equals(true)
  ownerConfirmed!: boolean;

  @IsString()
  @MinLength(1)
  @MaxLength(2048)
  photoUri!: string;
}
