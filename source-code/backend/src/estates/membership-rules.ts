import type { FactoryStatus } from '../users/factory.entity';
import type { MembershipStatus } from './estate-membership.entity';

/**
 * Multi-Factory-Addendum §4: the rules for estate–factory links, as plain functions (no database),
 * so every refusal is unit-tested and the service only loads facts and writes the result.
 */

/** Pending, approved and suspended links block a new request to the same factory. */
export const LIVE_STATUSES: readonly MembershipStatus[] = [
  'pending',
  'approved',
  'suspended',
];

export const MEMBERSHIP_SETTING_KEY = 'estateMemberships';

/** The platform's waiting period after a rejection (one setting for every factory). */
export const DEFAULT_REAPPLY_WAIT_DAYS = 14;

const DAY_MS = 86_400_000;

export const STATUS_LABELS: Record<MembershipStatus, string> = {
  pending: 'Pending',
  approved: 'Approved',
  rejected: 'Rejected',
  left: 'Left',
  suspended: 'Suspended',
};

/** `system_settings.estateMemberships.reapplyWaitDays`, a whole number of days 0–365; else 14. */
export function readReapplyWaitDays(value: unknown): number {
  const days = (value as { reapplyWaitDays?: unknown } | null | undefined)
    ?.reapplyWaitDays;
  return typeof days === 'number' &&
    Number.isInteger(days) &&
    days >= 0 &&
    days <= 365
    ? days
    : DEFAULT_REAPPLY_WAIT_DAYS;
}

export function reapplyDate(decidedAt: Date, waitDays: number): Date {
  return new Date(decidedAt.getTime() + waitDays * DAY_MS);
}

/** '24 Dec 2026', on the factory's calendar. */
export function formatDay(d: Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Colombo',
  }).format(d);
}

export interface FactoryFacts {
  name: string;
  status: FactoryStatus;
  acceptingNewSuppliers: boolean;
}

export interface LinkFacts {
  status: MembershipStatus;
  reapplyAfter: Date | null;
}

/**
 * Why this estate can't ask this factory now, or null if it can. `links` are this estate's links
 * with THIS factory (any status).
 */
export function requestRefusal(
  factory: FactoryFacts,
  links: LinkFacts[],
  now: Date,
): string | null {
  if (factory.status !== 'active') {
    return `${factory.name} isn't open on the platform.`;
  }
  if (!factory.acceptingNewSuppliers) {
    return `${factory.name} isn't taking new suppliers right now.`;
  }
  if (links.some((l) => l.status === 'pending')) {
    return `This estate has already asked ${factory.name}. Wait for its decision.`;
  }
  if (links.some((l) => l.status === 'approved')) {
    return `This estate already supplies ${factory.name}.`;
  }
  if (links.some((l) => l.status === 'suspended')) {
    return `${factory.name} has paused this estate's link. Contact the factory.`;
  }
  const wait = waitingUntil(links, now);
  if (wait) {
    return `${factory.name} turned this estate down. You can ask again on ${formatDay(wait)}.`;
  }
  return null;
}

/** The latest still-running waiting period after a rejection, if any. */
export function waitingUntil(links: LinkFacts[], now: Date): Date | null {
  const until = links
    .filter((l) => l.status === 'rejected' && l.reapplyAfter)
    .map((l) => l.reapplyAfter as Date)
    .filter((d) => d.getTime() > now.getTime())
    .sort((a, b) => b.getTime() - a.getTime());
  return until[0] ?? null;
}

const SUPPLIER_NO = /^[A-Z0-9][A-Z0-9-]{0,19}$/;

/** Trimmed and upper-cased; letters, digits and dashes, up to 20. Null if not valid. */
export function normaliseSupplierNo(raw: string): string | null {
  const v = raw.trim().toUpperCase();
  return SUPPLIER_NO.test(v) ? v : null;
}

/** The factory's next free number: the highest all-digit number + 1, zero-padded to 4. */
export function nextSupplierNo(existing: (string | null)[]): string {
  const numbers = existing
    .filter((n): n is string => n !== null && /^\d+$/.test(n))
    .map((n) => Number(n));
  const next = (numbers.length ? Math.max(...numbers) : 0) + 1;
  return String(next).padStart(4, '0');
}
