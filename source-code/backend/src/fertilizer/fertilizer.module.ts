import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FactorySettingEntity } from '../admin/factory-setting.entity';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { AgentDayStatusEntity } from '../dispatch/agent-day-status.entity';
import { CollectionAgentEntity } from '../dispatch/collection-agent.entity';
import { DevicePushTokenEntity } from '../dispatch/device-push-token.entity';
import { DispatchModule } from '../dispatch/dispatch.module';
import { RouteAssignmentEntity } from '../dispatch/route-assignment.entity';
import { EstateOwnerEntity } from '../estates/estate-owner.entity';
import { EstateEntity } from '../estates/estate.entity';
import { EstateMembershipEntity } from '../estates/estate-membership.entity';
import { RouteEntity } from '../estates/route.entity';
import { PluckingAccessService } from '../plucking/plucking-access.service';
import { EstateEmployee } from '../users/estate-employee.entity';
import { EstateManager } from '../users/estate-manager.entity';
import { UsersModule } from '../users/users.module';
import { AgentFertilizerHistoryService } from './agent-fertilizer-history.service';
import { FertilizerAgentController } from './fertilizer-agent.controller';
import { FertilizerAllocationEntity } from './fertilizer-allocation.entity';
import { FertilizerBatchEntity } from './fertilizer-batch.entity';
import { FertilizerChargeEntity } from './fertilizer-charge.entity';
import { FertilizerDeliveryEntity } from './fertilizer-delivery.entity';
import { FertilizerDeliveryService } from './fertilizer-delivery.service';
import { FertilizerItemPriceEntity } from './fertilizer-item-price.entity';
import { FertilizerNotificationEntity } from './fertilizer-notification.entity';
import { FertilizerNotificationService } from './fertilizer-notification.service';
import { FertilizerNotificationTasks } from './fertilizer-notification.tasks';
import { ExpiryNoticeService } from './expiry-notice.service';
import { ExpiryNoticeTasks } from './expiry-notice.tasks';
import { FertilizerPositionService } from './fertilizer-position.service';
import { FertilizerPaymentEntity } from './fertilizer-payment.entity';
import { FertilizerRequestEventEntity } from './fertilizer-request-event.entity';
import { FertilizerRequestEntity } from './fertilizer-request.entity';
import { FertilizerRequestService } from './fertilizer-request.service';
import { FertilizerSettingsService } from './fertilizer-settings.service';
import { FertilizerStockLedger } from './fertilizer-stock-ledger.service';
import { FertilizerViewService } from './fertilizer-view.service';
import { FertilizerController } from './fertilizer.controller';
import { FertilizerOwnerController } from './fertilizer-owner.controller';
import { FertilizerOwnerService } from './fertilizer-owner.service';
import { FertilizerService } from './fertilizer.service';
import { ItemPriceService } from './item-price.service';
import { SupplyItemEntity } from './supply-item.entity';
import { SupplyItemService } from './supply-item.service';
import { StockMovementEntity } from './stock-movement.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      FertilizerBatchEntity,
      StockMovementEntity,
      FertilizerRequestEntity,
      FertilizerChargeEntity,
      FertilizerAllocationEntity,
      FertilizerDeliveryEntity,
      FertilizerRequestEventEntity,
      FertilizerItemPriceEntity,
      SupplyItemEntity,
      FertilizerPaymentEntity,
      FertilizerNotificationEntity,
      // Read-only lookups bound a second time here (same pattern as before): estate name /
      // route / owner, the agent's shift, push tokens ("Stored, not delivered"), settings,
      // and the agent + cover rows behind an agent's delivery history.
      EstateEntity,
      EstateOwnerEntity,
      RouteEntity,
      AgentDayStatusEntity,
      DevicePushTokenEntity,
      FactorySettingEntity,
      CollectionAgentEntity,
      RouteAssignmentEntity,
      EstateMembershipEntity,
      // the estate app's fertilizer API (#222): who manages which estate
      EstateEmployee,
      EstateManager,
    ]),
    UsersModule,
    AuditModule,
    // route schedule, route → agent resolver, agent identity, permission checks, owner notifier
    DispatchModule,
    // the estate app's session check (#222)
    AuthModule,
  ],
  controllers: [
    FertilizerController,
    FertilizerAgentController,
    FertilizerOwnerController,
  ],
  providers: [
    FertilizerService,
    FertilizerStockLedger,
    FertilizerPositionService,
    FertilizerSettingsService,
    FertilizerViewService,
    FertilizerRequestService,
    FertilizerDeliveryService,
    FertilizerNotificationService,
    FertilizerNotificationTasks,
    // #175: batches close to expiry, to the factory's Managers' inbox
    ExpiryNoticeService,
    ExpiryNoticeTasks,
    AgentFertilizerHistoryService,
    ItemPriceService,
    SupplyItemService,
    FertilizerOwnerService,
    PluckingAccessService,
  ],
  // the Employee detail page's "Fertilizer deliveries" tab
  // FertilizerDeliveryService: a declared holiday moves deliveries off cancelled collection days
  exports: [
    AgentFertilizerHistoryService,
    FertilizerDeliveryService,
    // the Dashboard's request and expiry counts (Dashboard-Addendum)
    FertilizerViewService,
    FertilizerService,
  ],
})
export class FertilizerModule {}
