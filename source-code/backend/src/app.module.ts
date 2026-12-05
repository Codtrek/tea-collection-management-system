import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SearchModule } from './search/search.module';
import { AdminModule } from './admin/admin.module';
import { AuditModule } from './audit/audit.module';
import { ThrottlerModule, seconds } from '@nestjs/throttler';
import { IdentityThrottlerGuard } from './auth/identity-throttler.guard';
import { registerThrottler } from './auth/register-throttle';

import { AuthModule } from './auth/auth.module';
import { CollectionsModule } from './collections/collections.module';
import { DispatchModule } from './dispatch/dispatch.module';
import { EmployeesModule } from './employees/employees.module';
import { HolidaysModule } from './holidays/holidays.module';
import { PerformanceModule } from './performance/performance.module';
import { EstatesModule } from './estates/estates.module';
import { FertilizerModule } from './fertilizer/fertilizer.module';
import { ReportsModule } from './reports/reports.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { UsersModule } from './users/users.module';
import { ThrottlerStorageRedisService } from '@nest-lab/throttler-storage-redis';
import { RedisModule } from './redis/redis.module';
import { RedisService } from './redis/redis.service';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),

    RedisModule,
    ThrottlerModule.forRootAsync({
      imports: [RedisModule],
      inject: [RedisService],
      useFactory: (redisService: RedisService) => ({
        throttlers: [
          {
            // per signed-in user (identity-throttler.guard.ts); a portal page fires several
            // requests at once, and the dashboard more — 60 / 10 s (Users-Roles-Addendum §4a)
            name: 'short',
            ttl: seconds(10),
            limit: 60,
          },
          {
            name: 'medium',
            ttl: seconds(60),
            limit: 120,
          },
          {
            name: 'long',
            ttl: seconds(600),
            limit: 600,
          },
          {
            name: 'auth',
            ttl: seconds(60),
            limit: 5,
            skipIf: (context) => {
              const req = context.switchToHttp().getRequest();
              const path = String(req.originalUrl ?? req.url ?? '')
                .split('?')[0]
                .toLowerCase();

              return !(
                /\/auth\/(?:mobile\/|agent\/)?(?:login|register)\/?$/.test(
                  path,
                ) ||
                /\/auth\/mobile\/password-reset\/(?:request|verify|confirm)\/?$/.test(
                  path,
                )
              );
            },
          },
        ],
        errorMessage: 'Try again in shortly',
        storage: new ThrottlerStorageRedisService(redisService.client),
      }),
    }),

    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres' as const,
        url: config.getOrThrow<string>('DATABASE_URL'),
        autoLoadEntities: true,
        synchronize: false,
      }),
    }),

    UsersModule,
    AuthModule,
    CollectionsModule,
    DispatchModule,
    EstatesModule,
    EmployeesModule,
    HolidaysModule,
    PerformanceModule,
    FertilizerModule,
    ReportsModule,
    DashboardModule,
    AuditModule,
    AdminModule,
    SearchModule,
  ],

  providers: [
    {
      provide: APP_GUARD,
      useClass: IdentityThrottlerGuard,
    },
  ],
})
export class AppModule {}