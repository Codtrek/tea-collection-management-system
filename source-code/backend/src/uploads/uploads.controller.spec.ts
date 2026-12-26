import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
  type ExecutionContext,
  type INestApplication,
  type NestInterceptor,
  type Type,
} from '@nestjs/common';
import { GUARDS_METADATA, INTERCEPTORS_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AuthGuard } from '@nestjs/passport';
import type { Request } from 'express';
import type { Repository } from 'typeorm';
import type { AuthService } from '../auth/auth.service';
import { PERMISSION_META } from '../auth/permissions';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import {
  computeSha256,
  validateImageIntegrity,
} from './photo-integrity.validator';
import {
  StrictFileTypeValidator,
  allowedUploadMimeTypesForRole,
} from './strict-file-type.validator';
import { UploadAuthGuard, type UploadPrincipal } from './upload-auth.guard';
import {
  FILE_TOO_LARGE_MESSAGE,
  MAX_UPLOAD_SIZE_BYTES,
  TOO_MANY_FILES_MESSAGE,
} from './upload-limit.filter';
import { UploadedMediaEntity } from './uploaded-media.entity';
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

/** Builds a minimal valid JPEG containing an APP1 EXIF IFD0 Software tag and/or DateTimeOriginal. */
function buildJpegWithExif(options: {
  software?: string;
  dateTimeOriginal?: string;
  offsetTimeOriginal?: string;
}): Buffer {
  const ifd0Entries: Buffer[] = [];
  const extraParts: Buffer[] = [];

  const subTags: Array<[number, string]> = [];
  if (options.dateTimeOriginal) subTags.push([0x9003, options.dateTimeOriginal]);
  if (options.offsetTimeOriginal)
    subTags.push([0x9011, options.offsetTimeOriginal]);

  const hasSoftware = Boolean(options.software);
  const hasSubIfd = subTags.length > 0;
  const ifd0Count = (hasSoftware ? 1 : 0) + (hasSubIfd ? 1 : 0);
  const ifd0Start = 8;
  const ifd0Size = 2 + ifd0Count * 12 + 4;
  let nextOffset = ifd0Start + ifd0Size;

  if (options.software) {
    const strBuf = Buffer.from(`${options.software}\0`, 'ascii');
    const entry = Buffer.alloc(12);
    entry.writeUInt16LE(0x0131, 0); // Software tag
    entry.writeUInt16LE(2, 2); // ASCII
    entry.writeUInt32LE(strBuf.length, 4);
    if (strBuf.length <= 4) {
      strBuf.copy(entry, 8);
    } else {
      entry.writeUInt32LE(nextOffset, 8);
      extraParts.push(strBuf);
      nextOffset += strBuf.length;
    }
    ifd0Entries.push(entry);
  }

  if (hasSubIfd) {
    const subIfdOffset = nextOffset;
    const subIfdSize = 2 + subTags.length * 12 + 4;

    const ptrEntry = Buffer.alloc(12);
    ptrEntry.writeUInt16LE(0x8769, 0); // ExifOffset
    ptrEntry.writeUInt16LE(4, 2); // LONG
    ptrEntry.writeUInt32LE(1, 4);
    ptrEntry.writeUInt32LE(subIfdOffset, 8);
    ifd0Entries.push(ptrEntry);

    const subHeader = Buffer.alloc(2);
    subHeader.writeUInt16LE(subTags.length, 0);
    const subEntries: Buffer[] = [];
    const subData: Buffer[] = [];
    let dataOffset = subIfdOffset + subIfdSize;
    for (const [tag, value] of subTags) {
      const valueBuf = Buffer.from(`${value}\0`, 'ascii');
      const entry = Buffer.alloc(12);
      entry.writeUInt16LE(tag, 0);
      entry.writeUInt16LE(2, 2); // ASCII
      entry.writeUInt32LE(valueBuf.length, 4);
      if (valueBuf.length <= 4) {
        valueBuf.copy(entry, 8);
      } else {
        entry.writeUInt32LE(dataOffset, 8);
        subData.push(valueBuf);
        dataOffset += valueBuf.length;
      }
      subEntries.push(entry);
    }
    const subFooter = Buffer.alloc(4);

    extraParts.push(subHeader, ...subEntries, subFooter, ...subData);
  }

  const tiffHeader = Buffer.alloc(8);
  tiffHeader.write('II', 0, 'ascii');
  tiffHeader.writeUInt16LE(0x002a, 2);
  tiffHeader.writeUInt32LE(ifd0Start, 4);

  const ifd0CountBuf = Buffer.alloc(2);
  ifd0CountBuf.writeUInt16LE(ifd0Count, 0);
  const ifd0Next = Buffer.alloc(4);

  const exifBody = Buffer.concat([
    Buffer.from('Exif\0\0', 'ascii'),
    tiffHeader,
    ifd0CountBuf,
    ...ifd0Entries,
    ifd0Next,
    ...extraParts,
  ]);

  const app1Header = Buffer.alloc(4);
  app1Header.writeUInt16BE(0xffe1, 0);
  app1Header.writeUInt16BE(exifBody.length + 2, 2);

  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    app1Header,
    exifBody,
    Buffer.from([0xff, 0xda]),
  ]);
}

function buildPngWithText(text: string): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const data = Buffer.from(`Software\0${text}`, 'utf8');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const type = Buffer.from('tEXt', 'ascii');
  const crc = Buffer.alloc(4);
  return Buffer.concat([sig, len, type, data, crc]);
}

function formatExifUtc(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}:${pad(date.getUTCMonth() + 1)}:${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

describe('UploadsController security', () => {
  it('protects POST /uploads with UploadAuthGuard and no @PortalOnly()', () => {
    const classGuards = Reflect.getMetadata(
      GUARDS_METADATA,
      UploadsController,
    ) as unknown[];
    expect(classGuards).toContain(UploadAuthGuard);

    const permissionMeta = Reflect.getMetadata(
      PERMISSION_META,
      UploadsController.prototype.uploadDocument,
    );
    expect(permissionMeta).toBeUndefined();
  });

  const makeController = (options?: {
    existingHash?: boolean;
    existing?: Partial<UploadedMediaEntity>;
    /** Simulates losing a concurrent insert race: save() fails 23505 and findOne then returns this row. */
    raceWinner?: Partial<UploadedMediaEntity> | null;
  }) => {
    const uploadFile = jest.fn().mockResolvedValue({
      secure_url: 'mock-cloudinary-url',
      public_id: 'harboost/docs/x',
      format: 'png',
      resource_type: 'image',
    });
    const findOne = jest
      .fn()
      .mockResolvedValueOnce(
        options?.existing ??
          (options?.existingHash ? { id: 1, sha256: 'existing' } : null),
      )
      .mockResolvedValue(options?.raceWinner ?? null);
    const create = jest.fn((data: unknown) => data);
    const save =
      options?.raceWinner !== undefined
        ? jest.fn(() =>
            Promise.reject(Object.assign(new Error('dup'), { code: '23505' })),
          )
        : jest.fn((data: Record<string, unknown>) =>
            Promise.resolve({ ...data, id: 101 }),
          );

    const controller = new UploadsController(
      { uploadFile } as unknown as CloudinaryService,
      { findOne, create, save } as unknown as Repository<UploadedMediaEntity>,
    );
    return { controller, uploadFile, findOne, create, save };
  };

  it.each([
    ['CollectionAgent', 'image/jpeg', jpegBuf],
    ['CollectionAgent', 'image/png', pngBuf],
    ['CollectionAgent', 'image/webp', webpBuf],
    ['Estate Owner', 'image/jpeg', jpegBuf],
    ['Estate Manager', 'image/png', pngBuf],
    ['Administrator', 'application/pdf', pdfBuf],
  ])('allows %s to upload %s and records SHA-256 hash', async (role, mime, buf) => {
    const { controller, uploadFile, save } = makeController();
    const req = { user: { sub: '1', role } } as Request & {
      user: UploadPrincipal;
    };
    const res = await controller.uploadDocument(req, fileWith(mime, buf));
    expect(uploadFile).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(res.sha256).toBe(computeSha256(buf));
    expect(res.uploadedMediaId).toBe(101);
  });

  it('rejects duplicate uploads with 409 Conflict before calling Cloudinary', async () => {
    const { controller, uploadFile, save } = makeController({
      existingHash: true,
    });
    const req = { user: { sub: '1', role: 'CollectionAgent' } } as Request & {
      user: UploadPrincipal;
    };
    await expect(
      controller.uploadDocument(req, fileWith('image/jpeg', jpegBuf)),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(uploadFile).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  const storedRow = (
    overrides: Partial<UploadedMediaEntity> = {},
  ): Partial<UploadedMediaEntity> => ({
    id: 77,
    sha256: computeSha256(jpegBuf),
    public_id: 'harboost/docs/first',
    url: 'https://cdn.example/first.jpg',
    mime_type: 'image/jpeg',
    uploaded_by_user_id: 1,
    uploaded_by_role: 'CollectionAgent',
    ...overrides,
  });
  const agentReq = (sub = '1', role = 'CollectionAgent') =>
    ({ user: { sub, role } }) as Request & { user: UploadPrincipal };

  it('returns the stored record on a same-user retry without re-uploading', async () => {
    const { controller, uploadFile, save } = makeController({
      existing: storedRow(),
    });
    const res = await controller.uploadDocument(
      agentReq(),
      fileWith('image/jpeg', jpegBuf),
    );
    expect(res).toEqual({
      uploadedMediaId: 77,
      url: 'https://cdn.example/first.jpg',
      publicId: 'harboost/docs/first',
      format: 'jpg',
      resourceType: 'image',
      sha256: computeSha256(jpegBuf),
    });
    expect(uploadFile).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it.each([
    ['a different user', '2', 'CollectionAgent', {}],
    ['the same user id with a different role', '1', 'Estate Owner', {}],
    [
      'a null stored user id',
      'not-a-number',
      'CollectionAgent',
      { uploaded_by_user_id: null },
    ],
  ])(
    'rejects a duplicate from %s with 409 without re-uploading',
    async (_label, sub, role, overrides) => {
      const { controller, uploadFile, save } = makeController({
        existing: storedRow(overrides),
      });
      await expect(
        controller.uploadDocument(
          agentReq(sub, role),
          fileWith('image/jpeg', jpegBuf),
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(uploadFile).not.toHaveBeenCalled();
      expect(save).not.toHaveBeenCalled();
    },
  );

  it('returns the winning record when a concurrent same-user upload wins the insert race', async () => {
    const { controller, findOne } = makeController({
      raceWinner: storedRow(),
    });
    const res = await controller.uploadDocument(
      agentReq(),
      fileWith('image/jpeg', jpegBuf),
    );
    expect(res.uploadedMediaId).toBe(77);
    expect(res.url).toBe('https://cdn.example/first.jpg');
    expect(findOne).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['a different user', storedRow({ uploaded_by_user_id: 2 })],
    ['nobody (row vanished)', null],
  ])(
    'rejects with 409 when the insert race is won by %s',
    async (_label, winner) => {
      const { controller } = makeController({ raceWinner: winner });
      await expect(
        controller.uploadDocument(agentReq(), fileWith('image/jpeg', jpegBuf)),
      ).rejects.toBeInstanceOf(ConflictException);
    },
  );

  it.each([
    ['CollectionAgent', 'application/pdf', pdfBuf],
    ['Estate Owner', 'application/pdf', pdfBuf],
    ['Estate Manager', 'application/pdf', pdfBuf],
    ['Administrator', 'image/jpeg', jpegBuf],
    ['Administrator', 'image/png', pngBuf],
    ['Administrator', 'image/webp', webpBuf],
    ['Officer', 'application/pdf', pdfBuf],
    ['Manager', 'image/png', pngBuf],
  ])('rejects %s uploading %s with ForbiddenException', async (role, mime, buf) => {
    const { controller, uploadFile } = makeController();
    const req = { user: { sub: '1', role } } as Request & {
      user: UploadPrincipal;
    };
    await expect(
      controller.uploadDocument(req, fileWith(mime, buf)),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(uploadFile).not.toHaveBeenCalled();
  });
});

describe('validateImageIntegrity', () => {
  const now = new Date('2026-12-26T12:00:00Z');

  it('accepts a clean camera JPEG with matching capture time and valid GPS', () => {
    const buf = buildJpegWithExif({
      software: 'Pixel Camera',
      dateTimeOriginal: formatExifUtc(new Date('2026-12-26T11:30:00Z')),
      offsetTimeOriginal: '+00:00',
    });
    const meta = validateImageIntegrity(
      fileWith('image/jpeg', buf),
      {
        capturedAt: '2026-12-26T11:31:00Z',
        latitude: '6.9271',
        longitude: '79.8612',
      },
      now,
    );
    expect(meta.latitude).toBe(6.9271);
    expect(meta.longitude).toBe(79.8612);
    expect(meta.exifSoftware).toBe('Pixel Camera');
  });

  it('rejects JPEG edited with Photoshop / Canva / AI tools', () => {
    const buf = buildJpegWithExif({ software: 'Adobe Photoshop 2025' });
    expect(() =>
      validateImageIntegrity(fileWith('image/jpeg', buf), {}, now),
    ).toThrow(BadRequestException);
  });

  it('rejects PNG containing blocked AI generator text metadata', () => {
    const buf = buildPngWithText('Stable Diffusion XL');
    expect(() =>
      validateImageIntegrity(fileWith('image/png', buf), {}, now),
    ).toThrow(BadRequestException);
  });

  it('rejects JPEG with EXIF DateTimeOriginal in the future', () => {
    const buf = buildJpegWithExif({
      dateTimeOriginal: formatExifUtc(new Date('2026-12-26T13:00:00Z')),
      offsetTimeOriginal: '+00:00',
    });
    expect(() =>
      validateImageIntegrity(fileWith('image/jpeg', buf), {}, now),
    ).toThrow(BadRequestException);
  });

  it('rejects JPEG with EXIF DateTimeOriginal older than 7 days', () => {
    const buf = buildJpegWithExif({
      dateTimeOriginal: formatExifUtc(new Date('2026-12-01T12:00:00Z')),
      offsetTimeOriginal: '+00:00',
    });
    expect(() =>
      validateImageIntegrity(fileWith('image/jpeg', buf), {}, now),
    ).toThrow(BadRequestException);
  });

  it('rejects mismatched client capturedAt vs embedded EXIF timestamp', () => {
    const buf = buildJpegWithExif({
      dateTimeOriginal: formatExifUtc(new Date('2026-12-26T05:00:00Z')),
      offsetTimeOriginal: '+00:00',
    });
    expect(() =>
      validateImageIntegrity(
        fileWith('image/jpeg', buf),
        { capturedAt: '2026-12-26T11:50:00Z' },
        now,
      ),
    ).toThrow(BadRequestException);
  });

  describe('EXIF local time zones', () => {
    // 10:05 in Colombo (UTC+05:30)
    const colomboNow = new Date('2026-12-26T04:35:00Z');
    const savedDefault = process.env.DEFAULT_EXIF_TZ_OFFSET;
    afterEach(() => {
      if (savedDefault === undefined) delete process.env.DEFAULT_EXIF_TZ_OFFSET;
      else process.env.DEFAULT_EXIF_TZ_OFFSET = savedDefault;
    });

    it('accepts a local DateTimeOriginal with OffsetTimeOriginal +05:30', () => {
      const buf = buildJpegWithExif({
        dateTimeOriginal: '2026:12:26 10:00:00',
        offsetTimeOriginal: '+05:30',
      });
      const meta = validateImageIntegrity(
        fileWith('image/jpeg', buf),
        {},
        colomboNow,
      );
      expect(meta.exifCapturedAt?.toISOString()).toBe(
        '2026-12-26T04:30:00.000Z',
      );
    });

    it('falls back to +05:30 when the JPEG has no offset tag', () => {
      delete process.env.DEFAULT_EXIF_TZ_OFFSET;
      const buf = buildJpegWithExif({ dateTimeOriginal: '2026:12:26 10:00:00' });
      const meta = validateImageIntegrity(
        fileWith('image/jpeg', buf),
        {},
        colomboNow,
      );
      expect(meta.exifCapturedAt?.toISOString()).toBe(
        '2026-12-26T04:30:00.000Z',
      );
    });

    it('uses a valid DEFAULT_EXIF_TZ_OFFSET and ignores an invalid one', () => {
      const buf = buildJpegWithExif({ dateTimeOriginal: '2026:12:26 10:00:00' });
      process.env.DEFAULT_EXIF_TZ_OFFSET = '+00:00';
      expect(() =>
        validateImageIntegrity(fileWith('image/jpeg', buf), {}, colomboNow),
      ).toThrow(BadRequestException);
      process.env.DEFAULT_EXIF_TZ_OFFSET = 'Asia/Colombo';
      expect(
        validateImageIntegrity(fileWith('image/jpeg', buf), {}, colomboNow)
          .exifCapturedAt?.toISOString(),
      ).toBe('2026-12-26T04:30:00.000Z');
    });

    it('still rejects a genuinely future local timestamp', () => {
      const buf = buildJpegWithExif({
        dateTimeOriginal: '2026:12:26 12:00:00',
        offsetTimeOriginal: '+05:30',
      });
      expect(() =>
        validateImageIntegrity(fileWith('image/jpeg', buf), {}, colomboNow),
      ).toThrow(BadRequestException);
    });

    it('accepts a client capturedAt matching the offset-adjusted EXIF time', () => {
      const buf = buildJpegWithExif({
        dateTimeOriginal: '2026:12:26 10:00:00',
        offsetTimeOriginal: '+05:30',
      });
      const meta = validateImageIntegrity(
        fileWith('image/jpeg', buf),
        { capturedAt: '2026-12-26T04:31:00Z' },
        colomboNow,
      );
      expect(meta.capturedAt?.toISOString()).toBe('2026-12-26T04:31:00.000Z');
    });

    it('rejects a client capturedAt more than 2 hours from the offset-adjusted EXIF time', () => {
      const buf = buildJpegWithExif({
        dateTimeOriginal: '2026:12:26 10:00:00',
        offsetTimeOriginal: '+05:30',
      });
      // 10:00 read as UTC would be within 2h of this; adjusted (04:30Z) it is 5.5h off.
      expect(() =>
        validateImageIntegrity(
          fileWith('image/jpeg', buf),
          { capturedAt: '2026-12-26T10:00:00Z' },
          new Date('2026-12-26T10:01:00Z'),
        ),
      ).toThrow(BadRequestException);
    });
  });

  it('rejects invalid or incomplete GPS coordinates', () => {
    expect(() =>
      validateImageIntegrity(
        fileWith('image/jpeg', jpegBuf),
        { latitude: '6.9271' },
        now,
      ),
    ).toThrow(BadRequestException);
    expect(() =>
      validateImageIntegrity(
        fileWith('image/jpeg', jpegBuf),
        { latitude: '95', longitude: '79.8612' },
        now,
      ),
    ).toThrow(BadRequestException);
  });
});

describe('POST /uploads size limits', () => {
  it('passes limits { fileSize: 10 MB, files: 1 } to the FileInterceptor', () => {
    const interceptors = Reflect.getMetadata(
      INTERCEPTORS_METADATA,
      UploadsController.prototype.uploadDocument,
    ) as Array<Type<NestInterceptor>>;
    expect(interceptors).toHaveLength(1);
    const instance = new interceptors[0]() as unknown as {
      multer: { limits?: unknown };
    };
    expect(MAX_UPLOAD_SIZE_BYTES).toBe(10 * 1024 * 1024);
    expect(instance.multer.limits).toEqual({
      fileSize: 10 * 1024 * 1024,
      files: 1,
    });
  });

  let app: INestApplication<App>;
  const uploadFile = jest.fn();
  const findOne = jest.fn();
  const save = jest.fn();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [UploadsController],
      providers: [
        { provide: CloudinaryService, useValue: { uploadFile } },
        {
          provide: getRepositoryToken(UploadedMediaEntity),
          useValue: { findOne, save, create: jest.fn((d: unknown) => d) },
        },
      ],
    })
      .overrideGuard(UploadAuthGuard)
      .useValue({
        canActivate: (ctx: ExecutionContext) => {
          const req = ctx
            .switchToHttp()
            .getRequest<Request & { user: UploadPrincipal }>();
          req.user = { sub: '1', role: 'CollectionAgent' };
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    uploadFile.mockReset();
    findOne.mockReset();
    save.mockReset();
  });

  it('refuses a file just over 10 MB with 413 and a clear message, before any processing', async () => {
    const oversized = Buffer.alloc(MAX_UPLOAD_SIZE_BYTES + 1024);
    oversized.set([0xff, 0xd8, 0xff, 0xe0]);
    const res = await request(app.getHttpServer())
      .post('/uploads')
      .attach('file', oversized, {
        filename: 'big.jpg',
        contentType: 'image/jpeg',
      });
    expect(res.status).toBe(413);
    expect(res.body).toMatchObject({
      statusCode: 413,
      message: FILE_TOO_LARGE_MESSAGE,
    });
    expect(findOne).not.toHaveBeenCalled();
    expect(uploadFile).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it('refuses more than one file with 400 and a clear message', async () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const res = await request(app.getHttpServer())
      .post('/uploads')
      .attach('file', jpeg, { filename: 'a.jpg', contentType: 'image/jpeg' })
      .attach('file', jpeg, { filename: 'b.jpg', contentType: 'image/jpeg' });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      statusCode: 400,
      message: TOO_MANY_FILES_MESSAGE,
    });
    expect(uploadFile).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it('leaves other 400 responses unchanged', async () => {
    const res = await request(app.getHttpServer())
      .post('/uploads')
      .field('capturedAt', '2026-12-26T10:00:00Z');
    expect(res.status).toBe(400);
    expect((res.body as { message?: unknown }).message).not.toBe(
      TOO_MANY_FILES_MESSAGE,
    );
    expect(uploadFile).not.toHaveBeenCalled();
  });
});

describe('UploadAuthGuard', () => {
  const makeContext = (headers: Record<string, string>, user?: UploadPrincipal) => {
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
