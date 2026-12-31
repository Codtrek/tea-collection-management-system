import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OwnedEstatesController } from './owned-estates.controller';
import { OwnerEmployeesService } from './owner-employees.service';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditLogEntity } from '../audit/audit-log.entity';
import { AuditModule } from '../audit/audit.module';
import { DispatchModule } from '../dispatch/dispatch.module';
import { CollectionRecordEntity } from '../collections/collection-record.entity';
import { SettlementAdjustmentEntity } from '../collections/settlement-adjustment.entity';
import { FertilizerPaymentEntity } from '../fertilizer/fertilizer-payment.entity';
import { FertilizerBatchEntity } from '../fertilizer/fertilizer-batch.entity';
import { FertilizerChargeEntity } from '../fertilizer/fertilizer-charge.entity';
import { FertilizerRequestEntity } from '../fertilizer/fertilizer-request.entity';
import { StockMovementEntity } from '../fertilizer/stock-movement.entity';
import { UsersModule } from '../users/users.module';
import { FactorySettingEntity } from '../admin/factory-setting.entity';
import { EstateAdvancePlanService } from './estate-advance-plan.service';
import { EstateAdvanceRecoveryEntity } from './estate-advance-recovery.entity';
import { EstateAdvanceRescheduleEntity } from './estate-advance-reschedule.entity';
import { EstateAdvanceSettingsService } from './estate-advance-settings.service';
import { EstateAdvanceViewService } from './estate-advance-view.service';
import { EstateAdvanceEntity } from './estate-advance.entity';
import { EstateDocumentEntity } from './estate-document.entity';
import { EstateOwnerEntity } from './estate-owner.entity';
import { EstateEntity } from './estate.entity';
import { EstateLifetimeService } from './estate-lifetime.service';
import { EstatesController } from './estates.controller';
import { EstatesService } from './estates.service';
import { TransportStatusService } from './transport-status.service';
import { TransportRateEntity } from '../admin/transport-rate.entity';
import { RouteEntity } from './route.entity';
import { SettlementEntity } from './settlement.entity';
import { SettlementViewService } from './settlement-view.service';
import { SettlementGeneratorService } from './settlement-generator.service';
import { SettlementDeliveryExclusionEntity } from './settlement-delivery-exclusion.entity';
import { GradeRateEntity } from '../admin/grade-rate.entity';
import { NotificationEntity } from '../dispatch/notification.entity';
import { Factory } from '../users/factory.entity';
import { EstateMembershipEntity } from './estate-membership.entity';
import { EstateMembershipService } from './estate-membership.service';
import { FactoryDirectoryService } from './factory-directory.service';
import { MembershipController } from './membership.controller';
import { OwnerInboxService } from './owner-inbox.service';
import { OwnerMembershipController } from './owner-membership.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      EstateEntity,
      EstateOwnerEntity,
      EstateDocumentEntity,
      EstateAdvanceEntity,
      EstateAdvanceRecoveryEntity,
      EstateAdvanceRescheduleEntity,
      FactorySettingEntity,
      SettlementEntity,
      SettlementDeliveryExclusionEntity,
      GradeRateEntity,
      // transport rates (Administration-Addendum §4) — read to decide whether transport can be charged
      TransportRateEntity,
      RouteEntity,
      // Read-only lookups for the Estate Owner Lifetime History slice
      // (EST-03 amended + EST-10, EST-01 directory) — same cross-module
      // repository-binding pattern Fertilizer/Reports use. AuditModule only
      // exports AuditService, not its repository provider, so AuditLogEntity
      // is bound again here for @InjectRepository to work in this module.
      CollectionRecordEntity,
      SettlementAdjustmentEntity,
      FertilizerRequestEntity,
      FertilizerChargeEntity,
      StockMovementEntity,
      FertilizerBatchEntity,
      FertilizerPaymentEntity,
      AuditLogEntity,
      // estate–factory links (Multi-Factory-Addendum §4)
      EstateMembershipEntity,
      Factory,
      NotificationEntity,
    ]),
    UsersModule,
    AuthModule,
    AuditModule,
    // the factory's location, where the estate form's map opens
    DispatchModule,
  ],
  controllers: [
    EstatesController,
    OwnedEstatesController,
    MembershipController,
    OwnerMembershipController,
  ],
  providers: [
    OwnerEmployeesService,
    EstatesService,
    TransportStatusService,
    EstateLifetimeService,
    SettlementViewService,
    SettlementGeneratorService,
    EstateAdvanceViewService,
    EstateAdvancePlanService,
    EstateAdvanceSettingsService,
    EstateMembershipService,
    FactoryDirectoryService,
    OwnerInboxService,
  ],
  // the Dashboard's settlement counts (Dashboard-Addendum)
  exports: [
    SettlementViewService,
    TransportStatusService,
    EstateMembershipService,
  ],
})
export class EstatesModule {}
