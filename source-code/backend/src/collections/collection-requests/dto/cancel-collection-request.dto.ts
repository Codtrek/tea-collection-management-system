import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class CancelCollectionRequestDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason!: string;
}
