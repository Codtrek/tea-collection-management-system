/**
 * Phone / NIC rules for platform jobs (Multi-Factory-Addendum §2). Taken from #121's
 * owner-registration rules: releasing an identity frees the phone number and NIC so the real
 * person can register them.
 */

/** Sri Lankan mobile number: 0XXXXXXXXX or +94XXXXXXXXX (the same rule as System Users). */
export const PHONE_PATTERN = /^(?:\+94|0)\d{9}$/;

/** Sri Lankan NIC: old (9 digits + V/X) or new (12 digits) — the same rule as registration. */
export const NIC_PATTERN = /^(?:\d{9}[VX]|\d{12})$/;

/** NICs are stored as registered (upper-case V/X); compare the same way. */
export const normNic = (nic: string) => nic.trim().toUpperCase();

/** Both stored forms of one mobile number (sign-up accepts either). */
export function phoneVariants(phone: string): string[] {
  const p = phone.trim().replace(/[\s-]/g, '');
  const local = p.startsWith('+94') ? `0${p.slice(3)}` : p;
  const intl = local.startsWith('0') ? `+94${local.slice(1)}` : p;
  return [...new Set([p, local, intl])];
}

/**
 * The phone a released login keeps: unique (users.phone is UNIQUE NOT NULL) and never a real
 * number, so the real person can register theirs. Fits users.phone VARCHAR(15).
 */
export const releasedPhone = (userId: number) =>
  `RELEASED-${String(userId).padStart(6, '0')}`;

export const isReleasedPhone = (phone: string) => phone.startsWith('RELEASED-');

/** For audit before / after and console output: the NIC's last 4 only. */
export function maskNic(nic: string | null | undefined): string | null {
  if (!nic) return null;
  return nic.length <= 4
    ? '•'.repeat(nic.length)
    : `${'•'.repeat(nic.length - 4)}${nic.slice(-4)}`;
}

/** For audit and console output: the number's last 3 only. */
export function maskPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  if (isReleasedPhone(phone)) return phone;
  return phone.length <= 3
    ? '•'.repeat(phone.length)
    : `${'•'.repeat(phone.length - 3)}${phone.slice(-3)}`;
}
