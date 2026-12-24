import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CloudinaryModule } from '../cloudinary/cloudinary.module';
import { UploadAuthGuard } from './upload-auth.guard';
import { UploadsController } from './uploads.controller';

@Module({
  imports: [CloudinaryModule, AuthModule],
  controllers: [UploadsController],
  providers: [UploadAuthGuard],
})
export class UploadsModule {}
