import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import type { User } from './user.entity';

/**
 * Contact email rules shared by Users & Roles (an Administrator editing a user) and Profile (a
 * user editing their own). Email is not used to sign in to the portal or to reset a password.
 */
export const EMAIL_TAKEN = 'Another account already uses this email.';

/** Blank → null; otherwise trimmed, lower-cased and checked. Throws 400 on a bad address. */
export function cleanEmail(email: string | undefined | null): string | null {
  const e = (email ?? '').trim().toLowerCase();
  if (!e) return null;
  if (e.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) {
    throw new BadRequestException('Enter a valid email address');
  }
  return e;
}

/** 409 when another account already has this email (case-insensitive). Never says whose. */
export async function assertEmailFree(
  users: Pick<Repository<User>, 'find'>,
  email: string | null,
  exceptId: number | null,
): Promise<void> {
  if (!email) return;
  const all = await users.find();
  if (all.some((u) => u.id !== exceptId && u.email?.toLowerCase() === email)) {
    throw new ConflictException(EMAIL_TAKEN);
  }
}
