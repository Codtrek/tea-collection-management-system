import {
  ForbiddenException,
  UnauthorizedException,
  type ExecutionContext,
} from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AuthGuard } from '@nestjs/passport';
import type { Request } from 'express';
import type { AuthService } from '../auth/auth.service';
import { PERMISSION_META } from '../auth/permissions';
import {
  StrictFileTypeValidator,
  allowedUploadMimeTypesForRole,
} from './strict-file-type.validator';
import { UploadAuthGuard, type UploadPrincipal } from './upload-auth.guard';
import { UploadsController } from './uploads.controller';

const fileWith = (mimetype: string, buffer: Buffer): Express.Multer.File =>
  ({
    originalname: 'test.bin',
    mimetype,
    buffer,
    size: buffer.length,
  }) as Express.Multer.File;

const jpegBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const pngBuf = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00,
]);
const webpBuf = Buffer.concat([
  Buffer.from('RIFF', 'ascii'),
  Buffer.from([0x10, 0x00, 0x00, 0x00]),
  Buffer.from('WEBP', 'ascii'),
  Buffer.from('VP8 ', 'ascii'),
]);
const pdfBuf = Buffer.from('%PDF-1.7\n%test', 'ascii');

describe('UploadsController security', () => {
  it('protects POST /uploads with UploadAuthGuard and no @PortalOnly()', () => {
    const classGuards = Reflect.getMetadata(
      GUARDS_METADATA,
      UploadsController,
    ) as unknown[];
    expect(classGuards).toContain(UploadAuthGuard);

    const permissionMeta = Reflect.getMetadata(
      PERMISSION_META,
      // eslint-disable-next-line @typescript-eslint/unbound-method -- read as a metadata key, never called
      UploadsController.prototype.uploadDocument,
    ) as unknown;
    expect(permissionMeta).toBeUndefined();
  });

  const makeController = () => {
    const uploadFile = jest.fn().mockResolvedValue({
      secure_url: 'mock-cloudinary-url',
      public_id: 'harboost/docs/x',
      format: 'png',
      resource_type: 'image',
    });
    const controller = new UploadsController({
      uploadFile,
    });
    return { controller, uploadFile };
  };

  it.each([
    ['CollectionAgent', 'image/jpeg', jpegBuf],
    ['CollectionAgent', 'image/png', pngBuf],
    ['CollectionAgent', 'image/webp', webpBuf],
    ['Estate Owner', 'image/jpeg', jpegBuf],
    ['Estate Manager', 'image/png', pngBuf],
    ['Administrator', 'application/pdf', pdfBuf],
  ])('allows %s to upload %s', async (role, mime, buf) => {
    const { controller, uploadFile } = makeController();
    const req = { user: { sub: '1', role } } as Request & {
      user: UploadPrincipal;
    };
    await controller.uploadDocument(req, fileWith(mime, buf));
    expect(uploadFile).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['CollectionAgent', 'application/pdf', pdfBuf],
    ['Estate Owner', 'application/pdf', pdfBuf],
    ['Estate Manager', 'application/pdf', pdfBuf],
    ['Administrator', 'image/jpeg', jpegBuf],
    ['Administrator', 'image/png', pngBuf],
    ['Administrator', 'image/webp', webpBuf],
    ['Officer', 'application/pdf', pdfBuf],
    ['Manager', 'image/png', pngBuf],
  ])(
    'rejects %s uploading %s with ForbiddenException',
    async (role, mime, buf) => {
      const { controller, uploadFile } = makeController();
      const req = { user: { sub: '1', role } } as Request & {
        user: UploadPrincipal;
      };
      await expect(
        controller.uploadDocument(req, fileWith(mime, buf)),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(uploadFile).not.toHaveBeenCalled();
    },
  );
});

describe('UploadAuthGuard', () => {
  const makeContext = (
    headers: Record<string, string>,
    user?: UploadPrincipal,
  ) => {
    const req = { headers, user } as unknown as Request & {
      user?: UploadPrincipal;
    };
    return {
      req,
      context: {
        switchToHttp: () => ({ getRequest: () => req }),
      } as unknown as ExecutionContext,
    };
  };

  const superProto = Object.getPrototypeOf(
    UploadAuthGuard.prototype,
  ) as InstanceType<ReturnType<typeof AuthGuard>>;

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('returns 401 when no bearer token is provided', async () => {
    const guard = new UploadAuthGuard({
      requireEstateSession: jest.fn(),
    } as unknown as AuthService);
    const { context } = makeContext({});
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('allows Estate Owner / Manager via AuthService.requireEstateSession', async () => {
    jest
      .spyOn(superProto, 'canActivate')
      .mockRejectedValue(new UnauthorizedException());
    const requireEstateSession = jest.fn().mockResolvedValue({
      userId: 42,
      role: 'Estate Owner',
    });
    const guard = new UploadAuthGuard({
      requireEstateSession,
    } as unknown as AuthService);
    const { req, context } = makeContext({
      authorization: 'Bearer estate-token',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(requireEstateSession).toHaveBeenCalledWith('estate-token');
    expect(req.user).toEqual({ sub: '42', role: 'Estate Owner' });
  });

  it('rejects Officer and Manager portal tokens with 403', async () => {
    jest.spyOn(superProto, 'canActivate').mockResolvedValue(true);
    const guard = new UploadAuthGuard({
      requireEstateSession: jest.fn(),
    } as unknown as AuthService);
    const { context } = makeContext(
      { authorization: 'Bearer officer-token' },
      { sub: '7', role: 'Officer' },
    );

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('maps roles to the expected upload MIME allowlists', () => {
    expect(allowedUploadMimeTypesForRole('CollectionAgent')).toEqual([
      'image/jpeg',
      'image/png',
      'image/webp',
    ]);
    expect(allowedUploadMimeTypesForRole('Estate Owner')).toEqual([
      'image/jpeg',
      'image/png',
      'image/webp',
    ]);
    expect(allowedUploadMimeTypesForRole('Estate Manager')).toEqual([
      'image/jpeg',
      'image/png',
      'image/webp',
    ]);
    expect(allowedUploadMimeTypesForRole('Administrator')).toEqual([
      'application/pdf',
    ]);
    expect(allowedUploadMimeTypesForRole('Officer')).toEqual([]);
  });
});

describe('StrictFileTypeValidator', () => {
  const validator = new StrictFileTypeValidator();

  it.each([
    ['image/jpeg', jpegBuf],
    ['IMAGE/JPEG', jpegBuf],
    ['image/png', pngBuf],
    ['image/webp', webpBuf],
    ['application/pdf', pdfBuf],
  ])('accepts valid %s with matching magic bytes', (mime, buf) => {
    expect(validator.isValid(fileWith(mime, buf))).toBe(true);
  });

  it.each([
    ['text/html', Buffer.from('<script>alert(1)</script>')],
    ['image/svg+xml', Buffer.from('<svg></svg>')],
    ['application/x-custom/jpg', jpegBuf],
    ['application/pdf; charset=utf-8', pdfBuf],
    ['image/jpg', jpegBuf],
    ['image/png', pdfBuf],
    ['image/jpeg', pngBuf],
    ['image/webp', Buffer.from('RIFF\x00\x00\x00\x00WAVE', 'ascii')],
    ['application/pdf', Buffer.from('NOT_A_PDF')],
    ['image/png', Buffer.alloc(0)],
  ])('rejects invalid or spoofed %s', (mime, buf) => {
    expect(validator.isValid(fileWith(mime, buf))).toBe(false);
  });

  it('rejects missing file', () => {
    expect(validator.isValid(undefined)).toBe(false);
  });
});
