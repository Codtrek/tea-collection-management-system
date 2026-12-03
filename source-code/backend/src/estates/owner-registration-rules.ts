/*
  Estate-owner registration verification (Users-Roles-Addendum §12) — the pure rules: which
  decision is allowed in which state, and how a released login's identifiers are cleared. Tested in
  owner-registration-rules.spec.ts; the service applies them inside one transaction.
*/

export type RegistrationStatus =
  | 'pending'
  | 'rejected'
  | 'active'
  | 'suspended';
export type RegistrationAction = 'verify' | 'reject' | 'correct' | 'release';

export interface RegistrationState {
  status: string;
  /** set once the phone & NIC were freed (after an impersonation) */
  released: boolean;
}

/** Why `action` can't be done in this state, or null when it can. */
export function registrationRefusal(
  action: RegistrationAction,
  s: RegistrationState,
): string | null {
  if (s.released && action !== 'release')
    return 'This registration was released (its phone and NIC were freed); it can no longer be changed.';
  switch (action) {
    case 'verify':
      return s.status === 'pending' || s.status === 'rejected'
        ? null
        : 'Only a pending or rejected registration can be verified.';
    case 'reject':
      return s.status === 'pending'
        ? null
        : 'Only a pending registration can be rejected.';
    case 'correct':
      return s.status === 'pending' || s.status === 'rejected'
        ? null
        : 'Only a pending or rejected registration can be corrected here.';
    case 'release':
      if (s.released) return 'This registration was already released.';
      return s.status === 'rejected'
        ? null
        : 'Only a rejected registration can be released.';
  }
}

/**
 * The phone a released login keeps: unique (users.phone is UNIQUE NOT NULL) and never a real
 * number, so the real person can register theirs. Fits users.phone VARCHAR(15).
 */
export const releasedPhone = (userId: number) =>
  `RELEASED-${String(userId).padStart(6, '0')}`;

export const isReleasedPhone = (phone: string) => phone.startsWith('RELEASED-');

/** For audit before / after: the NIC's last 4 only. */
export function maskNic(nic: string | null | undefined): string | null {
  if (!nic) return null;
  return nic.length <= 4
    ? '•'.repeat(nic.length)
    : `${'•'.repeat(nic.length - 4)}${nic.slice(-4)}`;
}

/** Sri Lankan NIC: old (9 digits + V/X) or new (12 digits) — the same rule as registration. */
export const NIC_PATTERN = /^(?:\d{9}[VX]|\d{12})$/;
