import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FactorySettingEntity } from '../admin/factory-setting.entity';
import { PayrollSettingsService } from '../employees/payroll-settings.service';
import { EstateAdvanceSettingsService } from '../estates/estate-advance-settings.service';
import { InputLimitsController } from './input-limits.controller';

/** `GET /settings/input-limits` — the one list of input limits, for the portal's forms. */
@Module({
  imports: [TypeOrmModule.forFeature([FactorySettingEntity])],
  controllers: [InputLimitsController],
  providers: [PayrollSettingsService, EstateAdvanceSettingsService],
})
export class InputLimitsModule {}
