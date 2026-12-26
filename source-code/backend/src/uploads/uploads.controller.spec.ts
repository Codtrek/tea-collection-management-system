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
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { v2 as cloudinary } from 'cloudinary';
import { Writable } from 'stream';
import {
  CloudinaryService,
  FILE_LINK_SECONDS,
} from '../cloudinary/cloudinary.service';
import { FileLinkDto } from './dto/file-link.dto';
import {
  StrictFileTypeValidator,
  allowedUploadMimeTypesForRole,
} from './strict-file-type.validator';
import {
  UploadAuthGuard,
  claimedKind,
  type UploadPrincipal,
} from './upload-auth.guard';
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

/** A route handler of the controller, as Nest stores its metadata. */
const handler = (name: 'uploadDocument' | 'fileLink') =>
  Object.getOwnPropertyDescriptor(UploadsController.prototype, name)!
    .value as object;

describe('UploadsController security', () => {
  it('protects POST /uploads with UploadAuthGuard and no @PortalOnly()', () => {
    const classGuards = Reflect.getMetadata(
      GUARDS_METADATA,
      UploadsController,
    ) as unknown[];
    expect(classGuards).toContain(UploadAuthGuard);

    const permissionMeta = Reflect.getMetadata(
      PERMISSION_META,
      handler('uploadDocument'),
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
    } as unknown as CloudinaryService);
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

  it('answers with what the link route needs, and no address', async () => {
    const { controller, uploadFile } = makeController();
    const req = { user: { sub: '1', role: 'CollectionAgent' } } as Request & {
      user: UploadPrincipal;
    };
    await expect(
      controller.uploadDocument(req, fileWith('image/png', pngBuf)),
    ).resolves.toEqual({
      publicId: 'harboost/docs/x',
      format: 'png',
      resourceType: 'image',
    });
    expect(uploadFile).toHaveBeenCalledWith(expect.anything(), 'harboost/docs');
  });

  it.each(['Officer', 'Manager'])(
    'tells a %s their role may not upload',
    async (role) => {
      const { controller } = makeController();
      const req = { user: { sub: '1', role } } as Request & {
        user: UploadPrincipal;
      };
      await expect(
        controller.uploadDocument(req, fileWith('image/png', pngBuf)),
      ).rejects.toThrow('Your role is not permitted to upload files.');
    },
  );

  it('GET /uploads/link sits behind the same guard and returns a short link', () => {
    const fileLink = jest
      .fn()
      .mockReturnValue({ url: 'signed', expiresAt: 'later' });
    const controller = new UploadsController({
      fileLink,
    } as unknown as CloudinaryService);
    expect(
      Reflect.getMetadata(PERMISSION_META, handler('fileLink')) as unknown,
    ).toBeUndefined();
    expect(
      controller.fileLink({
        publicId: 'harboost/docs/x',
        format: 'jpg',
        resourceType: 'image',
      }),
    ).toEqual({ url: 'signed', expiresAt: 'later' });
    expect(fileLink).toHaveBeenCalledWith('harboost/docs/x', 'jpg', 'image');
  });
});

/** A token that claims `role`. Only its claim is read here; the real checks are stubbed. */
const tokenFor = (role: unknown) =>
  `h.${Buffer.from(JSON.stringify({ sub: '1', role })).toString('base64url')}.s`;

describe('claimedKind', () => {
  it.each([
    ['CollectionAgent', 'agent'],
    ['Estate Owner', 'estate'],
    ['Estate Manager', 'estate'],
    ['Administrator', 'portal'],
    ['Officer', 'portal'],
    ['Manager', 'portal'],
  ])('sends a %s token to the %s check', (role, kind) => {
    expect(claimedKind(tokenFor(role))).toBe(kind);
  });

  it.each([
    ['an unknown role', tokenFor('Platform Admin')],
    ['no role', tokenFor(undefined)],
    ['a token that is not a JWT', 'not-a-token'],
    ['a payload that is not JSON', 'h.!!!.s'],
  ])('picks no check for %s', (_label, token) => {
    expect(claimedKind(token)).toBeNull();
  });
});

describe('UploadAuthGuard', () => {
  const makeContext = (headers: Record<string, string>) => {
    const req = { headers } as unknown as Request & {
      user?: UploadPrincipal;
    };
    return {
      req,
      context: {
        switchToHttp: () => ({ getRequest: () => req }),
      } as unknown as ExecutionContext,
    };
  };

  /** The guard with its two passport checks replaced. */
  const makeGuard = (
    opts: {
      portal?: (req: Request & { user?: unknown }) => Promise<boolean>;
      agent?: (req: Request & { user?: unknown }) => Promise<boolean>;
      requireEstateSession?: jest.Mock;
    } = {},
  ) => {
    const requireEstateSession = opts.requireEstateSession ?? jest.fn();
    const guard = new UploadAuthGuard({
      requireEstateSession,
    } as unknown as AuthService);
    const wrap = (
      fn?: (req: Request & { user?: unknown }) => Promise<boolean>,
    ) =>
      jest.fn((ctx: ExecutionContext) =>
        fn
          ? fn(ctx.switchToHttp().getRequest())
          : Promise.reject(new Error('this check should not run')),
      );
    const portal = wrap(opts.portal);
    const agent = wrap(opts.agent);
    Object.assign(guard, { portal: { canActivate: portal } });
    Object.assign(guard, { agent: { canActivate: agent } });
    return { guard, portal, agent, requireEstateSession };
  };

  it('uses the real passport checks by default', () => {
    const guard = new UploadAuthGuard({} as AuthService);
    const inner = guard as unknown as Record<'portal' | 'agent', object>;
    expect(inner.portal).toBeInstanceOf(AuthGuard('jwt'));
    expect(inner.agent).toBeInstanceOf(AuthGuard('jwt-agent'));
  });

  it('returns 401 when no bearer token is provided', async () => {
    const { guard } = makeGuard();
    const { context } = makeContext({});
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('returns 401 for a token of no known kind, without running any check', async () => {
    const { guard, portal, agent, requireEstateSession } = makeGuard();
    const { context } = makeContext({
      authorization: `Bearer ${tokenFor('Platform Admin')}`,
    });
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(portal).not.toHaveBeenCalled();
    expect(agent).not.toHaveBeenCalled();
    expect(requireEstateSession).not.toHaveBeenCalled();
  });

  it('lets a collection agent in through the agent check only', async () => {
    const { guard, portal, agent } = makeGuard({
      agent: (req) => {
        req.user = { sub: 9, role: 'CollectionAgent', factoryId: 2 };
        return Promise.resolve(true);
      },
    });
    const { req, context } = makeContext({
      authorization: `Bearer ${tokenFor('CollectionAgent')}`,
    });
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(agent).toHaveBeenCalledTimes(1);
    expect(portal).not.toHaveBeenCalled();
    expect(req.user).toEqual({ sub: '9', role: 'CollectionAgent' });
  });

  it.each(['Administrator', 'Officer', 'Manager'])(
    'lets a %s in through the portal check only',
    async (role) => {
      const { guard, portal, agent } = makeGuard({
        portal: (req) => {
          req.user = { sub: '7', role, factoryId: 1 };
          return Promise.resolve(true);
        },
      });
      const { req, context } = makeContext({
        authorization: `Bearer ${tokenFor(role)}`,
      });
      await expect(guard.canActivate(context)).resolves.toBe(true);
      expect(portal).toHaveBeenCalledTimes(1);
      expect(agent).not.toHaveBeenCalled();
      expect(req.user).toEqual({ sub: '7', role });
    },
  );

  it("keeps the portal check's own refusal, e.g. an idle session", async () => {
    const idle = new UnauthorizedException('Session expired due to inactivity');
    const { guard } = makeGuard({ portal: () => Promise.reject(idle) });
    const { context } = makeContext({
      authorization: `Bearer ${tokenFor('Administrator')}`,
    });
    await expect(guard.canActivate(context)).rejects.toBe(idle);
  });

  it("keeps the agent check's own refusal", async () => {
    const ended = new UnauthorizedException('Session ended');
    const { guard } = makeGuard({ agent: () => Promise.reject(ended) });
    const { context } = makeContext({
      authorization: `Bearer ${tokenFor('CollectionAgent')}`,
    });
    await expect(guard.canActivate(context)).rejects.toBe(ended);
  });

  it('returns 401 when a check lets the request in without a user', async () => {
    const { guard } = makeGuard({ portal: () => Promise.resolve(true) });
    const { context } = makeContext({
      authorization: `Bearer ${tokenFor('Officer')}`,
    });
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('allows Estate Owner / Manager via AuthService.requireEstateSession', async () => {
    const requireEstateSession = jest.fn().mockResolvedValue({
      userId: 42,
      role: 'Estate Owner',
    });
    const { guard, portal, agent } = makeGuard({ requireEstateSession });
    const token = tokenFor('Estate Owner');
    const { req, context } = makeContext({ authorization: `Bearer ${token}` });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(requireEstateSession).toHaveBeenCalledWith(token);
    expect(portal).not.toHaveBeenCalled();
    expect(agent).not.toHaveBeenCalled();
    expect(req.user).toEqual({ sub: '42', role: 'Estate Owner' });
  });

  it("keeps the estate check's own refusal", async () => {
    const refused = new ForbiddenException('Not an estate account');
    const { guard } = makeGuard({
      requireEstateSession: jest.fn().mockRejectedValue(refused),
    });
    const { context } = makeContext({
      authorization: `Bearer ${tokenFor('Estate Manager')}`,
    });
    await expect(guard.canActivate(context)).rejects.toBe(refused);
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

const ID = 'harboost/docs/3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b';

describe('FileLinkDto', () => {
  const check = (q: Record<string, string>) =>
    validateSync(plainToInstance(FileLinkDto, q)).map((e) => e.property);

  it('accepts a file this app uploaded', () => {
    expect(
      check({ publicId: ID, format: 'jpg', resourceType: 'image' }),
    ).toEqual([]);
    expect(check({ publicId: ID, format: 'pdf', resourceType: 'raw' })).toEqual(
      [],
    );
  });

  it.each([
    ['another folder', 'harboost/other/3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b'],
    ['an old named upload', 'harboost/docs/receipt_ab12cd'],
    ['a path that climbs out', 'harboost/docs/../secret'],
    ['an id with more after it', `${ID}/x`],
    ['no id', ''],
  ])('refuses %s', (_label, publicId) => {
    expect(check({ publicId, format: 'jpg', resourceType: 'image' })).toEqual([
      'publicId',
    ]);
  });

  it('refuses other resource types and odd formats', () => {
    expect(
      check({ publicId: ID, format: 'jpg', resourceType: 'video' }),
    ).toEqual(['resourceType']);
    expect(
      check({ publicId: ID, format: 'jpg?x=1', resourceType: 'image' }),
    ).toEqual(['format']);
  });
});

describe('CloudinaryService', () => {
  afterEach(() => jest.restoreAllMocks());

  it('stores uploads as files that need a signed link, under a random name', async () => {
    const calls: Record<string, unknown>[] = [];
    jest
      .spyOn(cloudinary.uploader, 'upload_stream')
      .mockImplementation((opts: unknown, cb?: unknown) => {
        calls.push(opts as Record<string, unknown>);
        const done = cb as (e: unknown, r: unknown) => void;
        const sink = new Writable({
          write: (_c, _e, next) => next(),
          final: (next) => {
            done(undefined, { public_id: 'x' });
            next();
          },
        });
        return sink as unknown as ReturnType<
          typeof cloudinary.uploader.upload_stream
        >;
      });
    const service = new CloudinaryService();
    await service.uploadFile(fileWith('image/png', pngBuf), 'harboost/docs');
    await service.uploadFile(fileWith('image/png', pngBuf), 'harboost/docs');

    expect(calls[0]).toMatchObject({
      folder: 'harboost/docs',
      use_asset_folder_as_public_id_prefix: true,
      type: 'authenticated',
      use_filename: false,
      overwrite: false,
    });
    expect(calls[0].public_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(calls[1].public_id).not.toBe(calls[0].public_id);
  });

  it('makes a link that expires after 5 minutes', () => {
    const spy = jest
      .spyOn(cloudinary.utils, 'private_download_url')
      .mockReturnValue('signed');
    const now = Date.UTC(2026, 11, 26, 10, 0, 0);
    const link = new CloudinaryService().fileLink(
      ID,
      'jpg',
      'image',
      undefined,
      now,
    );
    expect(FILE_LINK_SECONDS).toBe(300);
    expect(spy).toHaveBeenCalledWith(ID, 'jpg', {
      resource_type: 'image',
      type: 'authenticated',
      expires_at: now / 1000 + 300,
    });
    expect(link).toEqual({
      url: 'signed',
      expiresAt: '2026-12-26T10:05:00.000Z',
    });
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
