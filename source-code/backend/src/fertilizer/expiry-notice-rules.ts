import type { FertilizerBatchEntity } from './fertilizer-batch.entity';
import { formatBatchId } from './fertilizer-map';
import { daysUntil, expiryBucketOf } from './fertilizer-position.service';

/**
 * #175 — which batches get a "close to expiry" inbox notice, and what it says. Pure.
 *
 * Close to expiry is exactly Fertilizer → Alerts' rule (`expiryBucketOf`): the "use first"
 * (≤ 7 days) and "expiring soon" (≤ the factory's `expiringSoonDays`) sections. Expired, empty
 * and discarded batches get none. Each active Manager of the batch's factory gets one notice per
 * batch and expiry date, ever: the dedupe key makes a second sweep (or a second server) a no-op,
 * and a batch whose expiry date is corrected gets one new notice for the new date.
 */

export type ExpiryNoticeBatch = Pick<
  FertilizerBatchEntity,
  | 'id'
  | 'item'
  | 'category'
  | 'quantityKg'
  | 'expiryDate'
  | 'discarded'
  | 'factoryId'
>;

export interface ExpiryNotice {
  userId: number;
  factoryId: number;
  title: string;
  body: string;
  refKey: string;
  dedupeKey: string;
}

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/** "5 Jan 2027" */
function dayLabel(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

function inDays(days: number): string {
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  return `in ${days} days`;
}

const kg = (v: number) =>
  `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(v)} kg`;

/** The dedupe key: one notice per batch, expiry date and recipient (fits varchar(80)). */
export const expiryDedupeKey = (
  batchId: number,
  expiryDate: string,
  userId: number,
) => `batch-expiry:${batchId}:${expiryDate}:${userId}`;

export function expiryNotices(input: {
  factoryId: number;
  today: string;
  windowDays: number;
  batches: readonly ExpiryNoticeBatch[];
  managerIds: readonly number[];
}): ExpiryNotice[] {
  const out: ExpiryNotice[] = [];
  for (const b of input.batches) {
    // only this factory's batches, whatever the caller passed
    if (b.factoryId !== input.factoryId) continue;
    const bucket = expiryBucketOf(b, input.today, input.windowDays);
    if (bucket !== 'soon' && bucket !== 'later') continue;
    const ref = formatBatchId(b.id);
    const days = daysUntil(input.today, b.expiryDate);
    const what =
      b.category === 'Beneficiary'
        ? 'Beneficiary item expiring'
        : 'Fertilizer batch expiring';
    const title = `${what}: ${b.item} (${ref})`;
    const body =
      `${kg(Number(b.quantityKg))} of ${b.item} in ${ref} expires on ${dayLabel(b.expiryDate)} ` +
      `(${inDays(days)}). ${bucket === 'soon' ? 'Use it first.' : 'Plan to use it before then.'} ` +
      'See Fertilizer → Alerts.';
    for (const userId of input.managerIds) {
      out.push({
        userId,
        factoryId: input.factoryId,
        title,
        body,
        refKey: ref,
        dedupeKey: expiryDedupeKey(b.id, b.expiryDate, userId),
      });
    }
  }
  return out;
}
