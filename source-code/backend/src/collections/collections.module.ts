import { ComplaintsController } from './complaints.controller';
import { ComplaintsService } from './complaints.service';
import { ComplaintsOwnerController } from './complaints-owner.controller';
import { ComplaintsOwnerService } from './complaints-owner.service';
import { PluckingAccessService } from '../plucking/plucking-access.service';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { UsersModule } from '../users/users.module';
import { DispatchModule } from '../dispatch/dispatch.module';
import { FactorySettingEntity } from '../admin/factory-setting.entity';
import { EstateOwnerEntity } from '../estates/estate-owner.entity';
import { EstateEntity } from '../estates/estate.entity';
import { RouteEntity } from '../estates/route.entity';
import { SettlementEntity } from '../estates/settlement.entity';
import { CollectionRecordEntity } from './collection-record.entity';
import { ComplaintEntity } from './complaint.entity';
import { DeliveryGradeLineEntity } from './delivery-grade-line.entity';
import { CollectionsController } from './collections.controller';
import { CollectionsService } from './collections.service';
import { CollectionSettingsService } from './collection-settings.service';
import { DeliveryGradeRevisionEntity } from './delivery-grade-revision.entity';
import { GradeCorrectionRequestEntity } from './grade-correction-request.entity';
import { GradingNotificationEntity } from './grading-notification.entity';
import { GradingNotificationService } from './grading-notification.service';
import { GradingNotificationTasks } from './grading-notification.tasks';
import { GradingService } from './grading.service';
import { CollectionRequestController } from './collection-requests/collection-request.controller';
import { CollectionRequestService } from './collection-requests/collection-request.service';
import { CollectionRequestEntity } from './collection-requests/tea-collection-request.entity';
import { EstateMembershipEntity } from '../estates/estate-membership.entity';
import { CollectionRequestAssignmentEntity } from './collection-requests/tea-collection-request-assignment.entity';
import { CollectionRequestAgentController } from './collection-requests/collection-request-agent.controller';
import { CollectionRequestAgentService } from './collection-requests/collection-request-agent.service';
import { TeaCollectionVerificationEntity } from './collection-requests/tea-collection-verification.entity';
import { TeaCollectionEvidenceEntity } from './collection-requests/tea-collection-evidence.entity';
import { TeaCollectionDiscrepancyEntity } from './collection-requests/tea-collection-discrepency.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      CollectionRecordEntity,
      DeliveryGradeLineEntity,
      EstateEntity,
      RouteEntity,
      ComplaintEntity,
      DeliveryGradeRevisionEntity,
      GradeCorrectionRequestEntity,
      GradingNotificationEntity,
      SettlementEntity,
      EstateOwnerEntity,
      FactorySettingEntity,
      CollectionRequestEntity,
      EstateMembershipEntity,
      CollectionRequestAssignmentEntity,
      TeaCollectionVerificationEntity,
      TeaCollectionDiscrepancyEntity,
      TeaCollectionEvidenceEntity,
    ]),
    DispatchModule,
    UsersModule,
    AuditModule,
    AuthModule,
  ],
  controllers: [
    // before CollectionsController: `/collections/complaints` is not a delivery id
    ComplaintsController,
    CollectionsController,
    CollectionRequestController,
    CollectionRequestAgentController,
    ComplaintsOwnerController,
  ],
  providers: [
    CollectionsService,
    CollectionRequestService,
    CollectionRequestAgentService,
    CollectionSettingsService,
    GradingService,
    GradingNotificationService,
    GradingNotificationTasks,
    ComplaintsService,
    ComplaintsOwnerService,
    PluckingAccessService,
  ],
  exports: [
    CollectionSettingsService,
    CollectionsService,
    GradingService,
    ComplaintsService,
  ],
})
export class CollectionsModule {}
