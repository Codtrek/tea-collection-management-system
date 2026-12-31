import { EmployeeAttendanceEntity } from '../employees/employee-attendance.entity';
import { AgentAttendanceLink } from './agent-attendance-link.service';
import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RolePermissionEntity } from '../admin/role-permission.entity';
import { FactorySettingEntity } from '../admin/factory-setting.entity';
import { SystemSettingEntity } from '../admin/system-setting.entity';
import { AuditModule } from '../audit/audit.module';
import { CollectionRecordEntity } from '../collections/collection-record.entity';
import { DeliveryGradeLineEntity } from '../collections/delivery-grade-line.entity';
import { EmployeeEntity } from '../employees/employee.entity';
import { EstateMembershipEntity } from '../estates/estate-membership.entity';
import { EstateEntity } from '../estates/estate.entity';
import { RouteEntity } from '../estates/route.entity';
import { FactoryEmployee } from '../users/factory-employee.entity';
import { Factory } from '../users/factory.entity';
import { User } from '../users/user.entity';
import { UsersModule } from '../users/users.module';
import { AgentDayStatusEntity } from './agent-day-status.entity';
import { AgentDirectoryService } from './agent-directory.service';
import { AgentHistoryService } from './agent-history.service';
import { AgentProvisioningService } from './agent-provisioning.service';
import { AgentLocationPingEntity } from './agent-location-ping.entity';
import { AgentSelfService } from './agent-self.service';
import { AgentTaskHooks } from './agent-task-hooks.service';
import { CandidateRankingService } from './candidate-ranking.service';
import { CollectionAgentEntity } from './collection-agent.entity';
import { DevicePushTokenEntity } from './device-push-token.entity';
import { DispatchAccessService } from './dispatch-access.service';
import { DispatchAgentController } from './dispatch-agent.controller';
import { DispatchNotifier } from './dispatch-notifier.service';
import { DispatchSettingsService } from './dispatch-settings.service';
import { DispatchController } from './dispatch.controller';
import { DispatchService } from './dispatch.service';
import { DispatchTasks } from './dispatch.tasks';
import { NotificationEntity } from './notification.entity';
import { PositionCacheService } from './position-cache.service';
import { RouteAssignmentEntity } from './route-assignment.entity';
import { RouteLoadService } from './route-load.service';
import { RouteNeighbourEntity } from './route-neighbour.entity';
import { RouteAssignmentService } from './route-assignment.service';
import { RouteResolverService } from './route-resolver.service';
import {
  RouteScheduleOverrideEntity,
  RouteScheduleWeekdayEntity,
} from './route-schedule.entity';
import { RouteScheduleService } from './route-schedule.service';
import { DayStopsService } from './day-stops.service';
import { FertilizerDeliveryEntity } from '../fertilizer/fertilizer-delivery.entity';
import { FertilizerRequestEntity } from '../fertilizer/fertilizer-request.entity';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    TypeOrmModule.forFeature([
      // the attendance record the board's absence writes through (AgentAttendanceLink)
      EmployeeAttendanceEntity,
      RouteAssignmentEntity,
      RouteNeighbourEntity,
      RouteScheduleWeekdayEntity,
      RouteScheduleOverrideEntity,
      AgentDayStatusEntity,
      AgentLocationPingEntity,
      DevicePushTokenEntity,
      NotificationEntity,
      CollectionAgentEntity,
      FactoryEmployee,
      Factory,
      User,
      EmployeeEntity,
      RouteEntity,
      EstateEntity,
      // which estates a factory works with (DispatchService.routeAgentForEstate)
      EstateMembershipEntity,
      CollectionRecordEntity,
      DeliveryGradeLineEntity,
      // the date's fertilizer stops on the board (DayStopsService)
      FertilizerDeliveryEntity,
      FertilizerRequestEntity,
      RolePermissionEntity,
      SystemSettingEntity,
      FactorySettingEntity,
    ]),
    UsersModule,
    AuditModule,
  ],
  controllers: [DispatchController, DispatchAgentController],
  providers: [
    AgentAttendanceLink,
    DayStopsService,
    RouteResolverService,
    RouteScheduleService,
    RouteLoadService,
    CandidateRankingService,
    AgentDirectoryService,
    AgentHistoryService,
    AgentProvisioningService,
    DispatchNotifier,
    DispatchAccessService,
    DispatchSettingsService,
    PositionCacheService,
    RouteAssignmentService,
    DispatchService,
    AgentSelfService,
    AgentTaskHooks,
    DispatchTasks,
  ],
  exports: [
    // attendance ↔ dispatch: one record, two views (Attendance-Leave-Addendum)
    DispatchService,
    AgentAttendanceLink,
    RouteResolverService,
    RouteScheduleService,
    AgentDirectoryService,
    AgentHistoryService,
    AgentProvisioningService,
    DispatchAccessService,
    DispatchNotifier,
    RouteLoadService,
    RouteAssignmentService,
    DispatchSettingsService,
    AgentSelfService,
    AgentTaskHooks,
  ],
})
export class DispatchModule {}
