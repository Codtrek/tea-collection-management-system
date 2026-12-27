import { BadRequestException } from '@nestjs/common';
import { createHash } from 'node:crypto';

export const MAX_CAPTURE_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days (allows offline-queued evidence)
export const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000; // 5 minutes clock skew tolerance
export const MAX_EXIF_CLIENT_DRIFT_MS = 2 * 60 * 60 * 1000; // 2 hours

const BLOCKED_SOFTWARE_PATTERNS = [
  'photoshop',
  'gimp',
  'canva',
  'snapseed',
  'lightroom',
  'pixlr',
  'picsart',
  'faceapp',
  'midjourney',
  'dall-e',
  'dalle',
  'stable diffusion',
  'comfyui',
  'automatic1111',
  'adobe firefly',
  'ms paint',
];

export interface ClientEvidenceMetadataInput {
  capturedAt?: string;
  latitude?: string;
  longitude?: string;
}

export interface ValidatedEvidenceMetadata {
  capturedAt: Date | null;
  latitude: number | null;
  longitude: number | null;
  exifSoftware: string | null;
  exifCapturedAt: Date | null;
}

export function computeSha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

function findBlockedSoftware(value: string): string | null {
  const lower = value.toLowerCase();
  return BLOCKED_SOFTWARE_PATTERNS.find((p) => lower.includes(p)) ?? null;
}

const EXIF_OFFSET_PATTERN = /^[+-](?:0\d|1[0-4]):[0-5]\d$/;
const FALLBACK_EXIF_TZ_OFFSET = '+05:30'; // Asia/Colombo

function validExifOffset(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed && EXIF_OFFSET_PATTERN.test(trimmed) ? trimmed : null;
}

/** Offset used when the JPEG carries no OffsetTime* tag (cameras store local wall-clock time). */
function defaultExifOffset(): string {
  return (
    validExifOffset(process.env.DEFAULT_EXIF_TZ_OFFSET) ??
    FALLBACK_EXIF_TZ_OFFSET
  );
}

function parseExifDateString(
  raw: string,
  offset?: string | null,
): Date | null {
  const match = raw
    .trim()
    .match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/);
  if (!match) return null;
  const [, y, mo, d, h, mi, s] = match;
  const tz = validExifOffset(offset) ?? defaultExifOffset();
  const iso = `${y}-${mo}-${d}T${h}:${mi}:${s}${tz}`;
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function readAsciiTag(
  buffer: Buffer,
  tiffStart: number,
  entryOffset: number,
  littleEndian: boolean,
): string | null {
  const type = littleEndian
    ? buffer.readUInt16LE(entryOffset + 2)
    : buffer.readUInt16BE(entryOffset + 2);
  const count = littleEndian
    ? buffer.readUInt32LE(entryOffset + 4)
    : buffer.readUInt32BE(entryOffset + 4);

  // TIFF ASCII type is 2
  if (type !== 2 || count === 0 || count > 2048) return null;

  const valueOffset =
    count <= 4
      ? entryOffset + 8
      : tiffStart +
        (littleEndian
          ? buffer.readUInt32LE(entryOffset + 8)
          : buffer.readUInt32BE(entryOffset + 8));

  if (valueOffset < 0 || valueOffset + count > buffer.length) return null;
  return buffer
    .subarray(valueOffset, valueOffset + count)
    .toString('ascii')
    .replace(/\0+$/, '')
    .trim();
}

export function extractJpegExifMetadata(buffer: Buffer): {
  software: string | null;
  capturedAt: Date | null;
} {
  let offset = 2; // Skip JPEG SOI (FF D8)
  while (offset + 4 < buffer.length && buffer[offset] === 0xff) {
    const marker = buffer[offset + 1];
    // Start of scan (no more metadata segments)
    if (marker === 0xda) break;
    const segmentLength = buffer.readUInt16BE(offset + 2);
    if (segmentLength < 2 || offset + 2 + segmentLength > buffer.length) break;

    if (marker === 0xe1) {
      const exifHeaderStart = offset + 4;
      const exifSignature = buffer
        .subarray(exifHeaderStart, exifHeaderStart + 6)
        .toString('ascii');
      if (exifSignature === 'Exif\0\0') {
        const tiffStart = exifHeaderStart + 6;
        if (tiffStart + 8 <= buffer.length) {
          const byteOrder = buffer
            .subarray(tiffStart, tiffStart + 2)
            .toString('ascii');
          const littleEndian = byteOrder === 'II';
          if (littleEndian || byteOrder === 'MM') {
            const readU16 = (pos: number) =>
              littleEndian
                ? buffer.readUInt16LE(pos)
                : buffer.readUInt16BE(pos);
            const readU32 = (pos: number) =>
              littleEndian
                ? buffer.readUInt32LE(pos)
                : buffer.readUInt32BE(pos);

            const ifd0Offset = readU32(tiffStart + 4);
            const ifd0Pos = tiffStart + ifd0Offset;
            let software: string | null = null;
            let capturedAt: Date | null = null;
            let exifIfdOffset: number | null = null;

            if (ifd0Pos + 2 <= buffer.length) {
              const entryCount = readU16(ifd0Pos);
              for (let i = 0; i < entryCount; i++) {
                const entry = ifd0Pos + 2 + i * 12;
                if (entry + 12 > buffer.length) break;
                const tag = readU16(entry);
                if (tag === 0x0131) {
                  software = readAsciiTag(
                    buffer,
                    tiffStart,
                    entry,
                    littleEndian,
                  );
                } else if (tag === 0x8769) {
                  exifIfdOffset = readU32(entry + 8);
                }
              }
            }

            if (exifIfdOffset !== null) {
              const subPos = tiffStart + exifIfdOffset;
              if (subPos + 2 <= buffer.length) {
                // 0x9003 DateTimeOriginal, 0x9004 DateTimeDigitized,
                // 0x9010 OffsetTime, 0x9011 OffsetTimeOriginal, 0x9012 OffsetTimeDigitized
                const tags = new Map<number, string>();
                const subCount = readU16(subPos);
                for (let i = 0; i < subCount; i++) {
                  const entry = subPos + 2 + i * 12;
                  if (entry + 12 > buffer.length) break;
                  const tag = readU16(entry);
                  if (
                    tag === 0x9003 ||
                    tag === 0x9004 ||
                    tag === 0x9010 ||
                    tag === 0x9011 ||
                    tag === 0x9012
                  ) {
                    const raw = readAsciiTag(
                      buffer,
                      tiffStart,
                      entry,
                      littleEndian,
                    );
                    if (raw) tags.set(tag, raw);
                  }
                }

                const general = validExifOffset(tags.get(0x9010));
                const original = tags.get(0x9003);
                const digitized = tags.get(0x9004);
                capturedAt =
                  (original
                    ? parseExifDateString(
                        original,
                        validExifOffset(tags.get(0x9011)) ?? general,
                      )
                    : null) ??
                  (digitized
                    ? parseExifDateString(
                        digitized,
                        validExifOffset(tags.get(0x9012)) ?? general,
                      )
                    : null);
              }
            }

            return { software, capturedAt };
          }
        }
      }
    }

    offset += 2 + segmentLength;
  }

  return { software: null, capturedAt: null };
}

export function extractPngSoftwareMetadata(buffer: Buffer): string | null {
  let offset = 8; // Skip PNG signature
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buffer.length) break;

    if (type === 'tEXt' || type === 'iTXt') {
      const text = buffer.subarray(dataStart, dataEnd).toString('utf8');
      if (findBlockedSoftware(text)) {
        return text.slice(0, 120);
      }
    }
    if (type === 'IEND') break;
    offset = dataEnd + 4; // Skip CRC
  }
  return null;
}

export function validateImageIntegrity(
  file: Express.Multer.File,
  input: ClientEvidenceMetadataInput = {},
  now: Date = new Date(),
): ValidatedEvidenceMetadata {
  const mime = file.mimetype.trim().toLowerCase();
  const nowMs = now.getTime();

  let capturedAt: Date | null = null;
  if (input.capturedAt !== undefined && input.capturedAt !== '') {
    const parsed = new Date(input.capturedAt);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException('Invalid capturedAt metadata timestamp.');
    }
    if (parsed.getTime() > nowMs + MAX_FUTURE_SKEW_MS) {
      throw new BadRequestException(
        'capturedAt timestamp cannot be in the future.',
      );
    }
    if (nowMs - parsed.getTime() > MAX_CAPTURE_AGE_MS) {
      throw new BadRequestException(
        'Photographic evidence is too old (older than 7 days).',
      );
    }
    capturedAt = parsed;
  }

  const hasLat = input.latitude !== undefined && input.latitude !== '';
  const hasLng = input.longitude !== undefined && input.longitude !== '';
  if (hasLat !== hasLng) {
    throw new BadRequestException(
      'Both latitude and longitude must be provided together.',
    );
  }

  let latitude: number | null = null;
  let longitude: number | null = null;
  if (hasLat && hasLng) {
    const lat = Number(input.latitude);
    const lng = Number(input.longitude);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      throw new BadRequestException('Invalid latitude coordinate.');
    }
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
      throw new BadRequestException('Invalid longitude coordinate.');
    }
    latitude = lat;
    longitude = lng;
  }

  let exifSoftware: string | null = null;
  let exifCapturedAt: Date | null = null;

  if (mime === 'image/jpeg') {
    const exif = extractJpegExifMetadata(file.buffer);
    exifSoftware = exif.software;
    exifCapturedAt = exif.capturedAt;
  } else if (mime === 'image/png') {
    exifSoftware = extractPngSoftwareMetadata(file.buffer);
  }

  if (exifSoftware) {
    const blocked = findBlockedSoftware(exifSoftware);
    if (blocked) {
      throw new BadRequestException(
        `Photo rejected: editing or AI-generation software metadata detected (${blocked}).`,
      );
    }
  }

  if (exifCapturedAt) {
    if (exifCapturedAt.getTime() > nowMs + MAX_FUTURE_SKEW_MS) {
      throw new BadRequestException(
        'Photo rejected: embedded EXIF capture date is in the future.',
      );
    }
    if (nowMs - exifCapturedAt.getTime() > MAX_CAPTURE_AGE_MS) {
      throw new BadRequestException(
        'Photo rejected: embedded EXIF capture date is older than 7 days.',
      );
    }
    if (
      capturedAt &&
      Math.abs(exifCapturedAt.getTime() - capturedAt.getTime()) >
        MAX_EXIF_CLIENT_DRIFT_MS
    ) {
      throw new BadRequestException(
        'Photo rejected: embedded EXIF capture date does not match reported capture time.',
      );
    }
  }

  return {
    capturedAt: capturedAt ?? exifCapturedAt,
    latitude,
    longitude,
    exifSoftware,
    exifCapturedAt,
  };
}
