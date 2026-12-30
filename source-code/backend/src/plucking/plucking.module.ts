import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { NotificationEntity } from '../dispatch/notification.entity';
import { EstateOwnerEntity } from '../estates/estate-owner.entity';
import { EstateEntity } from '../estates/estate.entity';
import { EstateEmployee } from '../users/estate-employee.entity';
import { EstateManager } from '../users/estate-manager.entity';
import { DailyPluckingRecordEntity } from './daily-plucking-record.entity';
import { EstateWorkerAttendanceEntity } from './estate-worker-attendance.entity';
import { PluckingCompletionReportEntity } from './plucking-completion-report.entity';
import { PluckingEmployeeEntity } from './plucking-employee.entity';
import { PluckingRecordRevisionEntity } from './plucking-record-revision.entity';
import { PluckingReportEventEntity } from './plucking-report-event.entity';
import { PluckingAccessService } from './plucking-access.service';
import { PluckingController } from './plucking.controller';
import { PluckingRecordsService } from './plucking-records.service';
import { PluckingReportsService } from './plucking-reports.service';

/** #219 daily plucking records and #220 completion reports (estate app, backend only). */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      DailyPluckingRecordEntity,
      EstateWorkerAttendanceEntity,
      PluckingCompletionReportEntity,
      PluckingEmployeeEntity,
      PluckingRecordRevisionEntity,
      PluckingReportEventEntity,
      EstateEmployee,
      EstateManager,
      EstateOwnerEntity,
      EstateEntity,
      NotificationEntity,
    ]),
    AuthModule,
  ],
  controllers: [PluckingController],
  providers: [
    PluckingAccessService,
    PluckingRecordsService,
    PluckingReportsService,
  ],
})
export class PluckingModule {}
