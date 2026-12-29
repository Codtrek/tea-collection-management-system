import { maskAccount } from '../admin/admin-map';
import { keyToLabel } from '../reports/reports-map';
import type { BankPaymentFileLineEntity } from './bank-payment-file-line.entity';
import type { BankPaymentFileEntity } from './bank-payment-file.entity';
import {
  addRefusal,
  formatBankFileId,
  type BankFileStatus,
  type LeftOutCode,
  type LeftOutPayment,
  type PayeeType,
  type PaymentCandidate,
} from './bank-file-rules';

/** What the portal gets. Account numbers only ever as '••••1234'. */

export interface PublicBankFile {
  id: number;
  /** 'BF-00012' */
  number: string;
  type: PayeeType;
  month: string;
  period: string;
  status: BankFileStatus;
  count: number;
  total: number;
  createdBy: string;
  createdAt: string;
  downloads: { count: number; lastBy: string | null; lastAt: string | null };
  cancel: {
    requestedBy: string;
    requestedAt: string;
    reason: string;
    /** the caller asked for it, so someone else has to confirm */
    requestedByMe: boolean;
    decidedBy: string | null;
    decidedAt: string | null;
    refusalNote: string | null;
  } | null;
}

export interface PublicBankFileLine {
  position: number;
  payeeName: string;
  description: string;
  bank: string;
  branch: string;
  accountMasked: string;
  amount: number;
  reference: string;
}

export interface PublicBankFileDetail extends PublicBankFile {
  lines: PublicBankFileLine[];
  leftOut: { name: string; amount: number | null; reason: string }[];
  /** while a cancel waits: how many people could confirm it (never the one who asked) */
  confirmers: number | null;
}

export interface PublicPreviewPayment {
  id: string;
  payeeName: string;
  description: string;
  bank: string;
  branch: string;
  accountMasked: string;
  amount: number;
  /** its method wasn't recorded, and someone added it by hand: it can be undone */
  added: { id: number; by: string; at: string; reason: string } | null;
}

export interface PublicPreviewLeftOut {
  id: string;
  payeeName: string;
  description: string;
  amount: number | null;
  code: LeftOutCode;
  reason: string;
  /** set when someone left it out by hand: it can be put back */
  byHand: { id: number; by: string; at: string } | null;
  /**
   * For a payment whose method wasn't recorded: whether it can be added by hand, and if not, why.
   * null for every other reason.
   */
  addByHand: { allowed: boolean; why: string | null } | null;
}

export interface PublicBankFilePreview {
  type: PayeeType;
  month: string;
  period: string;
  startMonth: string | null;
  /** why no file can be made for this month; the lists are then empty */
  blocked: string | null;
  payments: PublicPreviewPayment[];
  leftOut: PublicPreviewLeftOut[];
  count: number;
  total: number;
}

export interface PublicBankFileSettings {
  startMonth: string | null;
  setBy: string | null;
  setAt: string | null;
}

const iso = (d: Date | null): string | null =>
  d ? new Date(d).toISOString() : null;

export function toPublicFile(
  f: BankPaymentFileEntity,
  callerUserId: number,
): PublicBankFile {
  return {
    id: f.id,
    number: formatBankFileId(f.id),
    type: f.payeeType,
    month: f.month,
    period: keyToLabel(f.month),
    status: f.status,
    count: f.paymentCount,
    total: Number(f.totalAmount),
    createdBy: f.createdBy,
    createdAt: iso(f.createdAt)!,
    downloads: {
      count: f.downloadCount,
      lastBy: f.lastDownloadedBy,
      lastAt: iso(f.lastDownloadedAt),
    },
    cancel: f.cancelRequestedAt
      ? {
          requestedBy: f.cancelRequestedBy ?? '',
          requestedAt: iso(f.cancelRequestedAt)!,
          reason: f.cancelReason ?? '',
          requestedByMe: f.cancelRequestedByUserId === callerUserId,
          decidedBy: f.cancelDecidedBy,
          decidedAt: iso(f.cancelDecidedAt),
          refusalNote: f.cancelRefusalNote,
        }
      : null,
  };
}

export const toPublicLine = (
  l: BankPaymentFileLineEntity,
): PublicBankFileLine => ({
  position: l.position,
  payeeName: l.payeeName,
  description: l.description,
  bank: l.bankName,
  branch: l.bankBranch,
  accountMasked: maskAccount(l.accountNumber),
  amount: Number(l.amount),
  reference: l.reference,
});

export const toPreviewPayment = (
  p: PaymentCandidate,
): PublicPreviewPayment => ({
  id: p.sourceId,
  payeeName: p.payeeName,
  description: p.description,
  bank: p.bankName,
  branch: p.bankBranch,
  accountMasked: maskAccount(p.accountNumber),
  amount: p.cents / 100,
  added: p.added
    ? {
        id: p.added.id,
        by: p.added.by,
        at: iso(p.added.at)!,
        reason: p.added.note,
      }
    : null,
});

export const toPreviewLeftOut = (x: LeftOutPayment): PublicPreviewLeftOut => ({
  id: x.payment.sourceId,
  payeeName: x.payment.payeeName || x.payment.description,
  description: x.payment.description,
  amount: x.payment.amountKnown ? x.payment.cents / 100 : null,
  code: x.code,
  reason: x.reason,
  byHand:
    x.code === 'left_out' && x.payment.leftOut
      ? {
          id: x.payment.leftOut.id,
          by: x.payment.leftOut.by,
          at: iso(x.payment.leftOut.at)!,
        }
      : null,
  addByHand: x.code === 'not_recorded' ? addable(x.payment) : null,
});

function addable(p: PaymentCandidate): {
  allowed: boolean;
  why: string | null;
} {
  const why = addRefusal(p);
  return { allowed: why === null, why };
}
