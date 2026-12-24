import type { PublicTransportLine } from '../admin/transport-rules';
import type { SettlementEntity } from './settlement.entity';
/**
 * DB ↔ portal mapping for estate/advance/settlement status, plus the
 * `PublicEstate`/`PublicAdvance`/`PublicSettlement` shapes returned to the
 * portal. Mirrors `collections/collection-map.ts`'s DB→App pattern.
 */

export type DbEstateStatus = 'active' | 'inactive';
export type AppEstateStatus = 'Active' | 'Inactive';

export type DbAdvanceStatus = 'pending_deduction' | 'recovering' | 'deducted';
export type AppAdvanceStatus = 'Pending deduction' | 'Recovering' | 'Deducted';

/** 'legacy' = a seeded snapshot kept read-only and never processed (Settlement-Addendum). */
export type DbSettlementStatus = 'pending' | 'processed' | 'legacy';

/** How an estate owner is paid (Settlement-Period-View-Addendum). */
export type OwnerPaymentMethod = 'bank' | 'cash';
export type AppSettlementStatus = 'Pending' | 'Processed' | 'Legacy';

const DB_TO_APP_ESTATE_STATUS: Record<DbEstateStatus, AppEstateStatus> = {
  active: 'Active',
  inactive: 'Inactive',
};

const APP_TO_DB_ESTATE_STATUS: Record<AppEstateStatus, DbEstateStatus> = {
  Active: 'active',
  Inactive: 'inactive',
};

const DB_TO_APP_ADVANCE_STATUS: Record<DbAdvanceStatus, AppAdvanceStatus> = {
  pending_deduction: 'Pending deduction',
  recovering: 'Recovering',
  deducted: 'Deducted',
};

const DB_TO_APP_SETTLEMENT_STATUS: Record<
  DbSettlementStatus,
  AppSettlementStatus
> = {
  pending: 'Pending',
  processed: 'Processed',
  legacy: 'Legacy',
};

export function toAppEstateStatus(status: DbEstateStatus): AppEstateStatus {
  return DB_TO_APP_ESTATE_STATUS[status];
}

export function toDbEstateStatus(status: AppEstateStatus): DbEstateStatus {
  return APP_TO_DB_ESTATE_STATUS[status];
}

export function toAppAdvanceStatus(status: DbAdvanceStatus): AppAdvanceStatus {
  return DB_TO_APP_ADVANCE_STATUS[status];
}

export function toAppSettlementStatus(
  status: DbSettlementStatus,
): AppSettlementStatus {
  return DB_TO_APP_SETTLEMENT_STATUS[status];
}

/** 'EST-0001' — formatted from the estates.id serial, not stored directly. */
export function formatEstateId(id: number): string {
  return `EST-${String(id).padStart(4, '0')}`;
}

/** Inverse of `formatEstateId`. Throws (NaN) on a malformed id — caller turns that into a 404. */
export function parseEstateId(formatted: string): number {
  return Number(formatted.replace(/^EST-/, ''));
}

/* ── Portal-facing shapes — byte-identical to the portal's `features/estates/types.ts` ── */

export interface EstateBank {
  bank: string;
  branch: string;
  account: string;
}

export interface EstateDocument {
  name: string;
  uploadedOn: string;
}

export interface PublicEstate {
  id: string;
  estateName: string;
  ownerName: string;
  nic: string;
  contact: string;
  email?: string;
  location: string;
  address: string;
  route: string;
  /** the route's id, for a link to its Routes page; null when the estate is on no route */
  routeId: number | null;
  /** the map pin in decimal degrees; both null when there is none */
  lat: number | null;
  lng: number | null;
  selfDelivery: boolean;
  status: AppEstateStatus;
  ytdDeliveriesKg: number;
  bank: EstateBank;
  paymentMethod: OwnerPaymentMethod;
  documents: EstateDocument[];
  lastUpdatedBy?: string;
  lastUpdatedOn?: string;
}

export interface PublicAdvance {
  id: string;
  estateId: string;
  estateName: string;
  amount: number;
  reason: string;
  dateIssued: string;
  issuedBy: string;
  status: AppAdvanceStatus;
}

export interface PublicSettlement {
  id: string;
  estateId: string;
  estateName: string;
  period: string;
  superKg: number;
  normalKg: number;
  superRate: number;
  normalRate: number;
  transportCost: number;
  fertilizerDeduction: number;
  advanceDeduction: number;
  /** signed carry-over from grading corrections on settled deliveries (0 when none) */
  adjustment: number;
  status: AppSettlementStatus;
  selfDelivery: boolean;
  missingBank?: boolean;
  processedBy?: string;
  processedOn?: string;
  /**
   * Administration-Addendum §4 — the transport line: frozen when processed, live while
   * pending; null on history processed before the monthly charge existed.
   */
  transport?: PublicTransportLine | null;
  /** the gross the generator priced (Σ leaf lines by rate period); absent on seeded rows */
  grossAmount?: number;
  /** made by the settlement generator: its line-by-line calculation (frozen once processed) */
  generated?: boolean;
  /** 'Legacy' rows: why they are kept read-only */
  legacyReason?: string;
  /** a generated row the run leaves out, and why (e.g. a bank payout with no account) */
  excludedReason?: string;
  payoutMethod?: OwnerPaymentMethod;
  /**
   * The route stored on the settlement (Routes-Addendum §6): frozen when processed, so a
   * processed or legacy row keeps its route after the estate moves. Pending rows show the
   * estate's current route instead.
   */
  routeId?: number | null;
  routeName?: string | null;
}

/** The numeric parts of a settlement row (entity values arrive as decimal strings). */
export interface SettlementAmounts {
  superKg: string | number;
  normalKg: string | number;
  superRate: string | number;
  normalRate: string | number;
  transportCost: string | number;
  fertilizerDeduction: string | number;
  advanceDeduction: string | number;
  adjustmentAmount?: string | number | null;
  /** set on generated settlements — rate periods make kg × one rate wrong */
  grossAmount?: string | number | null;
}

/** Gross leaf value: what the generator priced, or kg × rate on a seeded row. */
export function settlementGross(s: SettlementAmounts): number {
  if (s.grossAmount !== undefined && s.grossAmount !== null) {
    return Number(s.grossAmount);
  }
  return (
    Number(s.superKg) * Number(s.superRate) +
    Number(s.normalKg) * Number(s.normalRate)
  );
}

/**
 * Net payable — the ONE place the formula lives backend-side:
 * gross − transport − fertilizer − advance + signed grading adjustment.
 */
export function settlementNet(s: SettlementAmounts): number {
  return (
    settlementGross(s) -
    Number(s.transportCost) -
    Number(s.fertilizerDeduction) -
    Number(s.advanceDeduction) +
    Number(s.adjustmentAmount ?? 0)
  );
}

/** A settlement row as the portal reads it (amounts as numbers, the stored route included). */
export function settlementToPublic(entity: SettlementEntity): PublicSettlement {
  return {
    id: entity.id,
    estateId: formatEstateId(entity.estateId),
    estateName: entity.estateName,
    period: entity.period,
    superKg: Number(entity.superKg),
    normalKg: Number(entity.normalKg),
    superRate: Number(entity.superRate),
    normalRate: Number(entity.normalRate),
    transportCost: Number(entity.transportCost),
    fertilizerDeduction: Number(entity.fertilizerDeduction),
    advanceDeduction: Number(entity.advanceDeduction),
    adjustment: Number(entity.adjustmentAmount ?? 0),
    ...(entity.grossAmount != null
      ? { grossAmount: Number(entity.grossAmount) }
      : {}),
    generated: entity.calculation != null || undefined,
    legacyReason: entity.legacyReason ?? undefined,
    excludedReason: entity.excludedReason ?? undefined,
    payoutMethod: entity.payoutMethod ?? undefined,
    routeId: entity.routeId,
    routeName: entity.routeName,
    status: toAppSettlementStatus(entity.status),
    selfDelivery: entity.selfDelivery,
    missingBank: entity.missingBank || undefined,
    processedBy: entity.processedBy ?? undefined,
    processedOn: entity.processedOn
      ? entity.processedOn.toISOString()
      : undefined,
    transport: null,
  };
}
