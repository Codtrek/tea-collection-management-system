import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RolePermissionEntity } from '../admin/role-permission.entity';
import { SearchController } from './search.controller';
import { SearchService } from './search.service';

@Module({
  imports: [TypeOrmModule.forFeature([RolePermissionEntity])],
  controllers: [SearchController],
  providers: [SearchService],
})
export class SearchModule {}
