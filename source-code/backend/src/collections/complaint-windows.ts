import { BadRequestException } from '@nestjs/common';
import { labelToKey } from '../reports/reports-map';

/**
 * When an estate owner may still raise a complaint (#208), decided on the server only:
 * - a weight complaint: on a graded delivery, until that estate's settlement for the delivery's
 *   month is processed (a read-only `legacy` month counts as settled too). `settlements.period`
 *   is the month's label ('August 2026');
 * - a fertilizer complaint: for 48 hours after the last delivered part of the request reached the
 *   server. The `complaints` table keeps no delivery attempt, so a request delivered in parts is
 *   complained about as a whole, from its last delivered part.
 */

export const FERTILIZER_COMPLAINT_HOURS = 48;

/** The codes the estate app reads (400 `{ statusCode, error, code, message }`). */
export type ComplaintRefusalCode =
  | 'DESCRIPTION_REQUIRED'
  | 'NOT_GRADED'
  | 'SETTLED'
  | 'NOT_DELIVERED'
  | 'WINDOW_CLOSED';

export function refusal(
  code: ComplaintRefusalCode,
  message: string,
): BadRequestException {
  return new BadRequestException({
    statusCode: 400,
    error: 'Bad Request',
    code,
    message,
  });
}

export const REFUSAL_TEXT: Record<ComplaintRefusalCode, string> = {
  DESCRIPTION_REQUIRED: 'Describe the problem.',
  NOT_GRADED:
    'This delivery is not graded yet. A weight complaint compares the estate and factory weights.',
  SETTLED:
    "This month's payment is already processed, so a weight complaint can no longer be raised.",
  NOT_DELIVERED: 'Nothing of this request has been delivered yet.',
  WINDOW_CLOSED: `A fertilizer complaint can be raised for ${FERTILIZER_COMPLAINT_HOURS} hours after delivery. That time has passed.`,
};

/** At least 3 characters after trimming, at most 1000. */
export function checkedDescription(raw: unknown): string {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (text.length < 3)
    throw refusal('DESCRIPTION_REQUIRED', REFUSAL_TEXT.DESCRIPTION_REQUIRED);
  return text.slice(0, 1000);
}

/* ── fertilizer: 48 hours after the last delivered part ── */

export interface DeliveryPartTimes {
  attemptNo: number;
  outcome: 'delivered' | 'partial' | 'failed' | null;
  /** server time the outcome arrived */
  syncedAt: Date | null;
  /** device time of the outcome */
  recordedAt: Date | null;
}

/** When a part counts as delivered: the server's time, or the device time if it has none. */
export function partTime(p: DeliveryPartTimes): Date | null {
  return p.syncedAt ?? p.recordedAt ?? null;
}

/** The last part with goods handed to the owner (delivered or partly delivered). */
export function lastDeliveredPart<T extends DeliveryPartTimes>(
  parts: T[],
): T | null {
  const delivered = parts.filter(
    (p) =>
      (p.outcome === 'delivered' || p.outcome === 'partial') &&
      partTime(p) !== null,
  );
  delivered.sort(
    (a, b) =>
      partTime(b)!.getTime() - partTime(a)!.getTime() ||
      b.attemptNo - a.attemptNo,
  );
  return delivered[0] ?? null;
}

/** The exact moment a fertilizer complaint can no longer be raised; null if nothing was delivered. */
export function fertilizerDeadline(parts: DeliveryPartTimes[]): Date | null {
  const last = lastDeliveredPart(parts);
  const at = last ? partTime(last) : null;
  return at
    ? new Date(at.getTime() + FERTILIZER_COMPLAINT_HOURS * 3600_000)
    : null;
}

/** Why an owner can't raise a fertilizer complaint now, or null when they can. */
export function fertilizerClosed(
  parts: DeliveryPartTimes[],
  now: Date,
): 'NOT_DELIVERED' | 'WINDOW_CLOSED' | null {
  const deadline = fertilizerDeadline(parts);
  if (!deadline) return 'NOT_DELIVERED';
  return now.getTime() < deadline.getTime() ? null : 'WINDOW_CLOSED';
}

/* ── weight: until the month's settlement is processed ── */

export interface SettlementState {
  estateId: number;
  period: string;
  status: string;
}

/** 'YYYY-MM' of a delivery date. */
export const periodOf = (collectionDate: string): string =>
  collectionDate.slice(0, 7);

/** 'YYYY-MM' of a settlement's period: its label ('August 2026'), or already a key. */
const periodKey = (period: string): string =>
  /^\d{4}-\d{2}$/.test(period) ? period : labelToKey(period);

/**
 * True when the estate's settlement for that month is processed or legacy. There is one live
 * settlement per estate and month (`settlements_estate_period_live_key`), whatever the factory.
 */
export function monthSettled(
  settlements: SettlementState[],
  estateId: number,
  collectionDate: string,
): boolean {
  const period = periodOf(collectionDate);
  return settlements.some(
    (s) =>
      s.estateId === estateId &&
      periodKey(s.period) === period &&
      (s.status === 'processed' || s.status === 'legacy'),
  );
}
