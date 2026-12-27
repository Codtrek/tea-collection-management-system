import { Injectable, BadRequestException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { v2 as cloudinary, UploadApiResponse } from 'cloudinary';
import { Readable } from 'stream';
import 'multer';

/** How long a link to open an uploaded file works. */
export const FILE_LINK_SECONDS = 5 * 60;

export type FileResourceType = 'image' | 'raw';

@Injectable()
export class CloudinaryService {
  /**
   * Stores a file that can't be opened by its address alone (`type: 'authenticated'`), under a
   * random name of ours: the original file name never becomes part of its address.
   */
  async uploadFile(
    file: Express.Multer.File,
    folder = 'harboost',
  ): Promise<UploadApiResponse> {
    if (!file) {
      throw new BadRequestException('No file provided');
    }

    return new Promise((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        {
          folder,
          public_id: randomUUID(),
          // the id is "<folder>/<random>" in both folder modes of an account
          use_asset_folder_as_public_id_prefix: true,
          type: 'authenticated',
          resource_type: 'auto', // images and PDFs
          use_filename: false,
          unique_filename: false,
          overwrite: false,
        },
        (error, result) => {
          if (error) {
            return reject(
              new Error(`Cloudinary upload failed: ${error.message}`),
            );
          }
          if (!result)
            return reject(new Error('Cloudinary upload returned empty'));
          resolve(result);
        },
      );

      Readable.from(file.buffer).pipe(uploadStream);
    });
  }

  /** A link that opens one stored file for a short time. */
  fileLink(
    publicId: string,
    format: string,
    resourceType: FileResourceType,
    seconds = FILE_LINK_SECONDS,
    now = Date.now(),
  ): { url: string; expiresAt: string } {
    const expiresAt = Math.floor(now / 1000) + seconds;
    return {
      url: cloudinary.utils.private_download_url(publicId, format, {
        resource_type: resourceType,
        type: 'authenticated',
        expires_at: expiresAt,
      }),
      expiresAt: new Date(expiresAt * 1000).toISOString(),
    };
  }
}
