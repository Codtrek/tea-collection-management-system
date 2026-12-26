import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  PayloadTooLargeException,
} from '@nestjs/common';
import type { Response } from 'express';

export const MAX_UPLOAD_SIZE_BYTES = 10 * 1024 * 1024;
export const FILE_TOO_LARGE_MESSAGE = 'File exceeds the 10 MB upload limit.';
export const TOO_MANY_FILES_MESSAGE =
  'Only one file may be uploaded per request.';

/** Nest's message for Multer's LIMIT_FILE_COUNT (optionally suffixed with " - <field>"). */
const MULTER_TOO_MANY_FILES = 'Too many files';

function messageOf(exception: HttpException): string {
  const body = exception.getResponse();
  if (typeof body === 'string') return body;
  const message = (body as { message?: unknown }).message;
  return typeof message === 'string' ? message : '';
}

/**
 * Scoped to POST /uploads. Multer's streaming limits surface as Nest's
 * PayloadTooLargeException ("File too large") and BadRequestException
 * ("Too many files"); this gives both a clear message. Every other
 * HttpException is answered exactly as Nest's default handler would.
 */
@Catch(PayloadTooLargeException, BadRequestException)
export class UploadLimitExceptionFilter implements ExceptionFilter {
  catch(exception: HttpException, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();

    if (exception instanceof PayloadTooLargeException) {
      const status = HttpStatus.PAYLOAD_TOO_LARGE;
      res.status(status).json({
        statusCode: status,
        error: 'Payload Too Large',
        message: FILE_TOO_LARGE_MESSAGE,
      });
      return;
    }

    if (messageOf(exception).startsWith(MULTER_TOO_MANY_FILES)) {
      const status = HttpStatus.BAD_REQUEST;
      res.status(status).json({
        statusCode: status,
        error: 'Bad Request',
        message: TOO_MANY_FILES_MESSAGE,
      });
      return;
    }

    const status = exception.getStatus();
    const body = exception.getResponse();
    res
      .status(status)
      .json(
        typeof body === 'object' ? body : { statusCode: status, message: body },
      );
  }
}
