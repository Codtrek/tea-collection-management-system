import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { dbPoolSize } from './db-pool';
import { SearchModule } from './search/search.module';
import { InputLimitsModule } from './common/input-limits.module';
import { AdminModule } from './admin/admin.module';
import { AuditModule } from './audit/audit.module';
import { ThrottlerModule } from '@nestjs/throttler';
import { IdentityThrottlerGuard } from './auth/identity-throttler.guard';
import { APP_THROTTLERS } from './auth/throttlers';
import { FactoryScopeInterceptor } from './auth/factory-scope.interceptor';
import { FactoryLeakSubscriber } from './auth/factory-leak.subscriber';
import { FactoryStampSubscriber } from './common/factory-stamp.subscriber';

import { AuthModule } from './auth/auth.module';
import { CollectionsModule } from './collections/collections.module';
import { RoutesModule } from './route-management/routes.module';
import { DispatchModule } from './dispatch/dispatch.module';
import { EmployeesModule } from './employees/employees.module';
import { HolidaysModule } from './holidays/holidays.module';
import { PerformanceModule } from './performance/performance.module';
import { EstatesModule } from './estates/estates.module';
import { PluckingModule } from './plucking/plucking.module';
import { FertilizerModule } from './fertilizer/fertilizer.module';
import { ReportsModule } from './reports/reports.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { BankFilesModule } from './bank-files/bank-files.module';
import { InboxModule } from './inbox/inbox.module';
import { UsersModule } from './users/users.module';
import { ThrottlerStorageRedisService } from '@nest-lab/throttler-storage-redis';
import { RedisModule } from './redis/redis.module';
import { RedisService } from './redis/redis.service';
import { UploadsModule } from './uploads/uploads.module';
import { AdminAuthModule } from './admin-auth/admin-auth.module';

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
        // every limit the API enforces, register included (auth/throttlers.ts)
        throttlers: APP_THROTTLERS,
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
        // connections this process may hold (DB_POOL_SIZE, default 5; see db-pool.ts)
        poolSize: dbPoolSize({
          DB_POOL_SIZE: config.get<string>('DB_POOL_SIZE'),
        }),
        autoLoadEntities: true,
        synchronize: false,
      }),
    }),

    ConfigModule.forRoot({
      isGlobal: true, // Loads backend/.env before CloudinaryProvider initializes
    }),
    UploadsModule,

    UsersModule,
    AuthModule,
    AdminAuthModule,
    CollectionsModule,
    DispatchModule,
    RoutesModule,
    EstatesModule,
    PluckingModule,
    EmployeesModule,
    HolidaysModule,
    PerformanceModule,
    BankFilesModule,
    FertilizerModule,
    ReportsModule,
    DashboardModule,
    InboxModule,
    AuditModule,
    AdminModule,
    SearchModule,
    InputLimitsModule,
  ],

  providers: [
    {
      provide: APP_GUARD,
      useClass: IdentityThrottlerGuard,
    },
    // multi-factory separation, step 0: logs only, never refuses (auth/factory-scope.ts)
    {
      provide: APP_INTERCEPTOR,
      useClass: FactoryScopeInterceptor,
    },
    FactoryLeakSubscriber,
    // step 1: every new factory-side record gets its factory_id
    FactoryStampSubscriber,
  ],
})
export class AppModule {}
