import { fmtLimit, INPUT_LIMITS } from '../common/input-limits';

/**
 * The cross-field stock checks the DTOs can't do alone (bug hunt #288, PR B): a batch expires
 * after it was received, and a stock-out charge (rate × kg) fits its column. Null when fine.
 */
export function batchDatesError(
  receivedDate: string,
  expiryDate: string | undefined,
): string | null {
  if (expiryDate !== undefined && expiryDate <= receivedDate) {
    return 'Expiry date must be after the date the batch was received.';
  }
  return null;
}

export function movementInputError(m: {
  type: 'Incoming' | 'Outgoing';
  batchId?: string;
  date: string;
  expiryDate?: string;
  quantityKg: number;
  ratePerKg?: number;
}): string | null {
  // Record incoming → new batch: the movement date is the batch's received date
  if (m.type === 'Incoming' && !m.batchId) {
    const dates = batchDatesError(m.date, m.expiryDate);
    if (dates) return dates;
  }
  if (m.type === 'Outgoing' && m.ratePerKg) {
    const charge = Math.round(m.ratePerKg * m.quantityKg * 100) / 100;
    if (charge > INPUT_LIMITS.chargeRs) {
      return `The charge (rate × quantity) can be at most Rs ${fmtLimit(INPUT_LIMITS.chargeRs)}. Split the dispatch.`;
    }
  }
  return null;
}
