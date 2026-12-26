import {
  Controller,
  ForbiddenException,
  MaxFileSizeValidator,
  ParseFilePipe,
  Post,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';
import { Scope } from '../auth/factory-scope';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import {
  StrictFileTypeValidator,
  allowedUploadMimeTypesForRole,
} from './strict-file-type.validator';
import { UploadAuthGuard, type UploadPrincipal } from './upload-auth.guard';

@Scope('factory', 'files')
@UseGuards(UploadAuthGuard)
@Controller('uploads')
export class UploadsController {
  constructor(private readonly cloudinaryService: CloudinaryService) {}

  @Post()
  @UseInterceptors(FileInterceptor('file'))
  async uploadDocument(
    @Req() req: Request & { user: UploadPrincipal },
    @UploadedFile(
      new ParseFilePipe({
        validators: [
          new MaxFileSizeValidator({ maxSize: 10 * 1024 * 1024 }), // 10 MB limit
          new StrictFileTypeValidator(),
        ],
      }),
    )
    file: Express.Multer.File,
  ) {
    const allowedMimes = allowedUploadMimeTypesForRole(req.user.role);
    const mime = file.mimetype.trim().toLowerCase();
    if (!allowedMimes.includes(mime)) {
      throw new ForbiddenException(
        `Your role may only upload: ${allowedMimes.join(', ')}.`,
      );
    }

    const result = await this.cloudinaryService.uploadFile(
      file,
      'harboost/docs',
    );

    return {
      url: result.secure_url,
      publicId: result.public_id,
      format: result.format,
      resourceType: result.resource_type,
    };
  }
}
