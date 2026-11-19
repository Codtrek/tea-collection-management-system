import { IsBoolean } from 'class-validator';

export class SetAcceptingDto {
  @IsBoolean()
  accepting: boolean;
}
