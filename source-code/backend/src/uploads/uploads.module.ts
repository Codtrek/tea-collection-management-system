import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { CloudinaryModule } from '../cloudinary/cloudinary.module';
import { UploadAuthGuard } from './upload-auth.guard';
import { UploadedMediaEntity } from './uploaded-media.entity';
import { UploadsController } from './uploads.controller';

@Module({
  imports: [
    CloudinaryModule,
    AuthModule,
    TypeOrmModule.forFeature([UploadedMediaEntity]),
  ],
  controllers: [UploadsController],
  providers: [UploadAuthGuard],
})
export class UploadsModule {}
