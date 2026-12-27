import { IsIn, Matches } from 'class-validator';
import type { FileResourceType } from '../../cloudinary/cloudinary.service';

/** The folder new uploads go to. */
export const UPLOAD_FOLDER = 'harboost/docs';

/** One uploaded file, as `POST /uploads` described it. */
export class FileLinkDto {
  /** only names this app gave: `harboost/docs/<random id>` */
  @Matches(
    /^harboost\/docs\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    { message: 'publicId must be a file uploaded through this app.' },
  )
  publicId: string;

  @Matches(/^[a-z0-9]{1,8}$/, { message: 'format must be a file format.' })
  format: string;

  @IsIn(['image', 'raw'])
  resourceType: FileResourceType;
}
