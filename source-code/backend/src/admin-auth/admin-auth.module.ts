import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PassportModule } from '@nestjs/passport';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { AdminAuditLogEntity } from '../admin/admin-audit-log.entity';
import { RedisModule } from '../redis/redis.module';
import { User } from '../users/user.entity';
import { AdminAuditService } from './admin-audit.service';
import { AdminAuthController } from './admin-auth.controller';
import { AdminAuthService } from './admin-auth.service';
import { AdminPasswordHistoryEntity } from './admin-password-history.entity';
import { AdminJwtGuard } from './admin-jwt.guard';
import { AdminJwtStrategy } from './admin-jwt.strategy';
import { AdminPasswordRotationService } from './admin-password-rotation.service';
import { AdminPasswordRotationTasks } from './admin-password-rotation.tasks';
import { AdminRolesGuard } from './admin-roles.guard';
import { PlatformAdminsController } from './platform-admins.controller';
import { PlatformAdminsService } from './platform-admins.service';
import { PwnedPasswordsService } from './pwned-passwords.service';

@Module({
  imports: [
    ConfigModule,
    PassportModule,
    AuthModule,
    RedisModule,
    TypeOrmModule.forFeature([
      User,
      AdminAuditLogEntity,
      AdminPasswordHistoryEntity,
    ]),
  ],
  controllers: [AdminAuthController, PlatformAdminsController],
  providers: [
    AdminAuditService,
    AdminAuthService,
    AdminJwtStrategy,
    AdminJwtGuard,
    AdminRolesGuard,
    AdminPasswordRotationService,
    AdminPasswordRotationTasks,
    PlatformAdminsService,
    PwnedPasswordsService,
  ],
  exports: [
    AdminAuditService,
    AdminJwtGuard,
    AdminRolesGuard,
  ],
})
export class AdminAuthModule {}
