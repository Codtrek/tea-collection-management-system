import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditModule } from '../audit/audit.module';
import { UsersModule } from '../users/users.module';
import { BankFileSettingsEntity } from './bank-file-settings.entity';
import { BankFilesController } from './bank-files.controller';
import { BankFilesService } from './bank-files.service';
import { BankPaymentFileLineEntity } from './bank-payment-file-line.entity';
import { BankPaymentFileEntity } from './bank-payment-file.entity';
import { BankPaymentLeftOutEntity } from './bank-payment-left-out.entity';
import { BankPaymentsReader } from './bank-payments.reader';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      BankPaymentFileEntity,
      BankPaymentFileLineEntity,
      BankPaymentLeftOutEntity,
      BankFileSettingsEntity,
    ]),
    AuditModule,
    UsersModule,
  ],
  controllers: [BankFilesController],
  providers: [BankFilesService, BankPaymentsReader],
})
export class BankFilesModule {}
