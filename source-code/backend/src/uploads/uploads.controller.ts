import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  MaxFileSizeValidator,
  ParseFilePipe,
  Post,
  Query,
  Req,
  UploadedFile,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { InjectRepository } from '@nestjs/typeorm';
import type { Request } from 'express';
import { Repository } from 'typeorm';
import { Scope } from '../auth/factory-scope';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { FileLinkDto, UPLOAD_FOLDER } from './dto/file-link.dto';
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
import {
  MAX_UPLOAD_SIZE_BYTES,
  UploadLimitExceptionFilter,
} from './upload-limit.filter';
import { UploadedMediaEntity } from './uploaded-media.entity';

const IMAGE_MIMES = new Set<string>(IMAGE_UPLOAD_MIME_TYPES);

const DUPLICATE_MESSAGE =
  'This file has already been uploaded. Duplicate uploads are not allowed.';

const FORMAT_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

/** True only for the same signed-in user and role; two null user ids never match. */
export function isSameUploader(
  existing: UploadedMediaEntity,
  userIdNum: number,
  role: string,
): boolean {
  return (
    Number.isInteger(userIdNum) &&
    existing.uploaded_by_user_id === userIdNum &&
    existing.uploaded_by_role === role
  );
}

/**
 * The standard upload response, rebuilt from a stored `uploaded_media` row. Like a first upload's
 * answer, it has no address that opens the file by itself (see `GET /uploads/link`).
 */
export function toUploadResponse(existing: UploadedMediaEntity) {
  return {
    uploadedMediaId: existing.id,
    publicId: existing.public_id,
    format:
      FORMAT_BY_MIME[existing.mime_type] ??
      existing.mime_type.split('/').pop() ??
      '',
    // Cloudinary's own choice for the file (it keeps PDFs as `image`), read from its address
    resourceType: existing.url.includes('/raw/') ? 'raw' : 'image',
    sha256: existing.sha256,
  };
}

/**
 * Files: estate owners, estate managers and collectors upload photos, the Administrator uploads
 * PDFs. A stored file opens only through a short-lived link from `GET /uploads/link`, for someone
 * signed in.
 */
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
  @UseFilters(UploadLimitExceptionFilter)
  // Multer enforces the size while streaming, so an oversized file is refused
  // (413) before it is fully buffered in memory.
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_UPLOAD_SIZE_BYTES, files: 1 },
    }),
  )
  async uploadDocument(
    @Req() req: Request & { user: UploadPrincipal },
    @UploadedFile(
      new ParseFilePipe({
        validators: [
          new MaxFileSizeValidator({ maxSize: MAX_UPLOAD_SIZE_BYTES }), // 10 MB limit
          new StrictFileTypeValidator(),
        ],
      }),
    )
    file: Express.Multer.File,
    @Body() metadata: ClientEvidenceMetadataInput = {},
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

    const isImage = IMAGE_MIMES.has(mime);
    const validatedMeta = isImage
      ? validateImageIntegrity(file, metadata)
      : { capturedAt: null, latitude: null, longitude: null };

    const sha256 = computeSha256(file.buffer);
    const userIdNum = Number(req.user.sub);
    const existing = await this.uploadedMediaRepo.findOne({
      where: { sha256 },
    });
    if (existing) {
      // A retry after a client-side timeout: the first attempt already saved it.
      if (isSameUploader(existing, userIdNum, req.user.role)) {
        return toUploadResponse(existing);
      }
      throw new ConflictException(DUPLICATE_MESSAGE);
    }

    const result = await this.cloudinaryService.uploadFile(file, UPLOAD_FOLDER);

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
        // Lost a race with a concurrent upload of the same bytes.
        const winner = await this.uploadedMediaRepo.findOne({
          where: { sha256 },
        });
        if (winner && isSameUploader(winner, userIdNum, req.user.role)) {
          return toUploadResponse(winner);
        }
        throw new ConflictException(DUPLICATE_MESSAGE);
      }
      throw error;
    }

    // what GET /uploads/link needs to open it again; no address that opens it by itself
    return {
      uploadedMediaId: saved.id,
      publicId: result.public_id,
      format: result.format,
      resourceType: result.resource_type,
      sha256,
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
