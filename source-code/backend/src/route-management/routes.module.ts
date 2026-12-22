import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditModule } from '../audit/audit.module';
import { CollectionRecordEntity } from '../collections/collection-record.entity';
import { DispatchModule } from '../dispatch/dispatch.module';
import { RouteAssignmentEntity } from '../dispatch/route-assignment.entity';
import { RouteScheduleWeekdayEntity } from '../dispatch/route-schedule.entity';
import { EstateMembershipEntity } from '../estates/estate-membership.entity';
import { EstateOwnerEntity } from '../estates/estate-owner.entity';
import { EstateEntity } from '../estates/estate.entity';
import { RouteEntity } from '../estates/route.entity';
import { FertilizerDeliveryEntity } from '../fertilizer/fertilizer-delivery.entity';
import { FertilizerRequestEntity } from '../fertilizer/fertilizer-request.entity';
import { UsersModule } from '../users/users.module';
import { RouteMapService } from './route-map.service';
import { RoutePendingStopChangeEntity } from './route-pending-stop-change.entity';
import { RouteStopChangeService } from './route-stop-change.service';
import { RouteStopChangesTasks } from './route-stop-changes.tasks';
import {
  EmployeeRoutesController,
  RoutesController,
} from './routes.controller';
import { RoutesService } from './routes.service';

/** Routes-Addendum: factories manage their own collection routes. */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      RouteEntity,
      EstateEntity,
      EstateOwnerEntity,
      EstateMembershipEntity,
      RouteAssignmentEntity,
      RouteScheduleWeekdayEntity,
      RoutePendingStopChangeEntity,
      CollectionRecordEntity,
      FertilizerRequestEntity,
      FertilizerDeliveryEntity,
    ]),
    DispatchModule,
    AuditModule,
    UsersModule,
  ],
  controllers: [RoutesController, EmployeeRoutesController],
  providers: [
    RoutesService,
    RouteStopChangeService,
    RouteMapService,
    RouteStopChangesTasks,
  ],
  exports: [RoutesService, RouteStopChangeService],
})
export class RoutesModule {}
