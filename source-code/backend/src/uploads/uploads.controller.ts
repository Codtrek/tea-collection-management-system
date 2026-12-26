import {
  Body,
  ConflictException,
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
import { InjectRepository } from '@nestjs/typeorm';
import type { Request } from 'express';
import { Repository } from 'typeorm';
import { Scope } from '../auth/factory-scope';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import {
  computeSha256,
  validateImageIntegrity,
  type ClientEvidenceMetadataInput,
} from './photo-integrity.validator';
import {
  IMAGE_UPLOAD_MIME_TYPES,
  StrictFileTypeValidator,
  allowedUploadMimeTypesForRole,
} from './strict-file-type.validator';
import { UploadAuthGuard, type UploadPrincipal } from './upload-auth.guard';
import { UploadedMediaEntity } from './uploaded-media.entity';

const IMAGE_MIMES = new Set<string>(IMAGE_UPLOAD_MIME_TYPES);

@Scope('factory', 'files')
@UseGuards(UploadAuthGuard)
@Controller('uploads')
export class UploadsController {
  constructor(
    private readonly cloudinaryService: CloudinaryService,
    @InjectRepository(UploadedMediaEntity)
    private readonly uploadedMediaRepo: Repository<UploadedMediaEntity>,
  ) {}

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
    @Body() metadata: ClientEvidenceMetadataInput = {},
  ) {
    const allowedMimes = allowedUploadMimeTypesForRole(req.user.role);
    const mime = file.mimetype.trim().toLowerCase();
    if (!allowedMimes.includes(mime)) {
      throw new ForbiddenException(
        `Your role may only upload: ${allowedMimes.join(', ')}.`,
      );
    }

    const isImage = IMAGE_MIMES.has(mime);
    const validatedMeta = isImage
      ? validateImageIntegrity(file, metadata)
      : { capturedAt: null, latitude: null, longitude: null };

    const sha256 = computeSha256(file.buffer);
    const existing = await this.uploadedMediaRepo.findOne({
      where: { sha256 },
    });
    if (existing) {
      throw new ConflictException(
        'This file has already been uploaded. Duplicate uploads are not allowed.',
      );
    }

    const result = await this.cloudinaryService.uploadFile(file, 'harboost/docs');

    const userIdNum = Number(req.user.sub);
    const record = this.uploadedMediaRepo.create({
      sha256,
      public_id: result.public_id,
      url: result.secure_url,
      mime_type: mime,
      uploaded_by_user_id: Number.isInteger(userIdNum) ? userIdNum : null,
      uploaded_by_role: req.user.role,
      captured_at: validatedMeta.capturedAt,
      latitude: validatedMeta.latitude,
      longitude: validatedMeta.longitude,
    });

    let saved: UploadedMediaEntity;
    try {
      saved = await this.uploadedMediaRepo.save(record);
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code)
          : '';
      if (code === '23505') {
        throw new ConflictException(
          'This file has already been uploaded. Duplicate uploads are not allowed.',
        );
      }
      throw error;
    }

    return {
      uploadedMediaId: saved.id,
      url: result.secure_url,
      publicId: result.public_id,
      format: result.format,
      resourceType: result.resource_type,
      sha256,
    };
  }
}
