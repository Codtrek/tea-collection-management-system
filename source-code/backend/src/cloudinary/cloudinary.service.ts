import { Injectable, BadRequestException } from '@nestjs/common';
import { v2 as cloudinary, UploadApiResponse } from 'cloudinary';
import { Readable } from 'stream';
import 'multer';

@Injectable()
export class CloudinaryService {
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
          resource_type: 'auto', // Automatically handles both images and PDFs
          // Optional: keeps original filename for PDFs so downloads look clean
          use_filename: true,
          unique_filename: true,
        },
        (error, result) => {
          // Cloudinary passes a plain response object, not an Error.
          if (error) return reject(new Error(error.message, { cause: error }));
          if (!result)
            return reject(new Error('Cloudinary upload returned empty'));
          resolve(result);
        },
      );

      Readable.from(file.buffer).pipe(uploadStream);
    });
  }
}
