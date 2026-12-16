import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PassportModule } from '@nestjs/passport';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { AdminAuditLogEntity } from '../admin/admin-audit-log.entity';
import { User } from '../users/user.entity';
import { AdminAuditService } from './admin-audit.service';
import { AdminAuthController } from './admin-auth.controller';
import { AdminAuthService } from './admin-auth.service';
import { AdminJwtGuard } from './admin-jwt.guard';
import { AdminJwtStrategy } from './admin-jwt.strategy';
import { AdminRolesGuard } from './admin-roles.guard';

@Module({
  imports: [
    ConfigModule,
    PassportModule,
    AuthModule,
    TypeOrmModule.forFeature([User, AdminAuditLogEntity]),
  ],
  controllers: [AdminAuthController],
  providers: [
    AdminAuditService,
    AdminAuthService,
    AdminJwtStrategy,
    AdminJwtGuard,
    AdminRolesGuard,
  ],
  exports: [
    AdminAuditService,
    AdminJwtGuard,
    AdminRolesGuard,
  ],
})
export class AdminAuthModule {}
