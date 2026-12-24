import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NotificationEntity } from '../dispatch/notification.entity';
import { InboxController } from './inbox.controller';
import { InboxService } from './inbox.service';
import { InboxTasks } from './inbox.tasks';

/** The portal inbox's reads and its daily clean-up. Writes live with each decision (portal-inbox.ts). */
@Module({
  imports: [TypeOrmModule.forFeature([NotificationEntity])],
  controllers: [InboxController],
  providers: [InboxService, InboxTasks],
})
export class InboxModule {}
