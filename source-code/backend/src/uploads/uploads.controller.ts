import {
  Controller,
  ForbiddenException,
  Get,
  MaxFileSizeValidator,
  ParseFilePipe,
  Post,
  Query,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';
import { Scope } from '../auth/factory-scope';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { FileLinkDto, UPLOAD_FOLDER } from './dto/file-link.dto';
import {
  StrictFileTypeValidator,
  allowedUploadMimeTypesForRole,
} from './strict-file-type.validator';
import { UploadAuthGuard, type UploadPrincipal } from './upload-auth.guard';

/**
 * Files: estate owners, estate managers and collectors upload photos, the Administrator uploads
 * PDFs. A stored file opens only through a short-lived link from `GET /uploads/link`, for someone
 * signed in.
 */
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
    if (allowedMimes.length === 0) {
      throw new ForbiddenException(
        'Your role is not permitted to upload files.',
      );
    }
    const mime = file.mimetype.trim().toLowerCase();
    if (!allowedMimes.includes(mime)) {
      throw new ForbiddenException(
        `Your role may only upload: ${allowedMimes.join(', ')}.`,
      );
    }

    const result = await this.cloudinaryService.uploadFile(file, UPLOAD_FOLDER);

    // what GET /uploads/link needs to open it again; no address that opens it by itself
    return {
      publicId: result.public_id,
      format: result.format,
      resourceType: result.resource_type,
    };
  }

  /** A link that opens the file for 5 minutes. */
  @Get('link')
  fileLink(@Query() q: FileLinkDto) {
    return this.cloudinaryService.fileLink(
      q.publicId,
      q.format,
      q.resourceType,
    );
  }
}
