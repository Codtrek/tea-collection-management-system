import { FileValidator } from '@nestjs/common';

const ALLOWED_MIME_SIGNATURES = new Map<string, (buf: Buffer) => boolean>([
  [
    'image/jpeg',
    (buf) =>
      buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff,
  ],
  [
    'image/png',
    (buf) =>
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a,
  ],
  [
    'image/webp',
    (buf) =>
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP',
  ],
  [
    'application/pdf',
    (buf) =>
      buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-',
  ],
]);

export const IMAGE_UPLOAD_MIME_TYPES = Object.freeze([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export const PDF_UPLOAD_MIME_TYPES = Object.freeze(['application/pdf']);

export const ALLOWED_UPLOAD_MIME_TYPES = Object.freeze([
  ...ALLOWED_MIME_SIGNATURES.keys(),
]);

const ROLE_UPLOAD_MIME_ALLOWLIST: Readonly<Record<string, readonly string[]>> =
  Object.freeze({
    CollectionAgent: IMAGE_UPLOAD_MIME_TYPES,
    'Estate Owner': IMAGE_UPLOAD_MIME_TYPES,
    'Estate Manager': IMAGE_UPLOAD_MIME_TYPES,
    Administrator: PDF_UPLOAD_MIME_TYPES,
  });

export function allowedUploadMimeTypesForRole(
  role: string,
): readonly string[] {
  return ROLE_UPLOAD_MIME_ALLOWLIST[role] ?? [];
}

export class StrictFileTypeValidator extends FileValidator<
  Record<string, never>,
  Express.Multer.File
> {
  constructor() {
    super({});
  }

  isValid(file?: Express.Multer.File): boolean {
    if (!file || typeof file.mimetype !== 'string') {
      return false;
    }

    const mime = file.mimetype.trim().toLowerCase();
    const matchesMagicBytes = ALLOWED_MIME_SIGNATURES.get(mime);
    if (!matchesMagicBytes) {
      return false;
    }

    if (!Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
      return false;
    }

    return matchesMagicBytes(file.buffer);
  }

  buildErrorMessage(): string {
    return `Validation failed (allowed types are: ${ALLOWED_UPLOAD_MIME_TYPES.join(', ')} with matching file content)`;
  }
}
