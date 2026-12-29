/**
 * Which payments go into a bank payment file, and why the others don't (Bank-File-Addendum).
 * Pure rules, tested in bank-file-rules.spec.ts. Amounts are whole cents everywhere, so totals
 * add up exactly.
 */

import { keyToLabel } from '../reports/reports-map';

/** Estate owners are paid by settlement, staff by payroll. A file holds one kind only. */
export const PAYEE_TYPES = ['owners', 'staff'] as const;
export type PayeeType = (typeof PAYEE_TYPES)[number];

/** `cancel_requested` still counts as active: its payments stay locked in until it is confirmed. */
export type BankFileStatus = 'active' | 'cancel_requested' | 'cancelled';

export const LEAVE_OUT_REASONS = [
  'paid_another_way',
  'details_being_checked',
  'on_hold',
  'other',
] as const;
export type LeaveOutReason = (typeof LEAVE_OUT_REASONS)[number];

export const LEAVE_OUT_LABELS: Record<LeaveOutReason, string> = {
  paid_another_way: 'Already paid another way',
  details_being_checked: 'Bank details being checked',
  on_hold: 'On hold',
  other: 'Other',
};

/** What someone can decide by hand about one payment. */
export type PaymentChoice = 'left_out' | 'added';

export type LeftOutCode =
  | 'in_file'
  | 'left_out'
  | 'not_recorded'
  | 'not_processed'
  | 'legacy'
  | 'cash'
  | 'method_changed'
  | 'not_positive'
  | 'missing_details'
  | 'bad_account';

/** 'YYYY-MM' */
export const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

/** 'BF-00012' */
export const formatBankFileId = (id: number): string =>
  `BF-${String(id).padStart(5, '0')}`;

/** Rupees (a DB decimal string or a number) to whole cents. */
export const toCents = (rs: string | number): number =>
  Math.round(Number(rs) * 100);

/** Whole cents to a plain amount: 1234560 → '12345.60'. */
export function centsToAmount(cents: number): string {
  const abs = Math.abs(cents);
  return `${cents < 0 ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

export const sumCents = (xs: { cents: number }[]): number =>
  xs.reduce((s, x) => s + x.cents, 0);

/** One settlement or payroll row, with the payee's details as they are now. */
export interface PaymentCandidate {
  /** the settlement's or payroll row's id; also the reference in the file */
  sourceId: string;
  /** the estate (owners) or employee (staff) row to lock */
  personId: number;
  payeeName: string;
  /** what it is for, on screen */
  description: string;
  cents: number;
  state: 'final' | 'draft' | 'legacy';
  /** a draft whose stored figures aren't its real ones yet has no amount to show */
  amountKnown: boolean;
  /** how the payee is paid now */
  method: 'bank' | 'cash';
  /** how it was going to be paid when it was processed; null when that wasn't recorded (old rows) */
  processedMethod: 'bank' | 'cash' | null;
  bankName: string;
  bankBranch: string;
  accountNumber: string;
  /** the active file it is already in */
  inFile: number | null;
  /** its method wasn't recorded, and someone added it by hand */
  added: { id: number; note: string; by: string; at: Date } | null;
  /** left out by hand and not put back */
  leftOut: {
    id: number;
    reason: LeaveOutReason;
    note: string | null;
    by: string;
    at: Date;
  } | null;
}

export interface LeftOutPayment {
  payment: PaymentCandidate;
  code: LeftOutCode;
  reason: string;
}

/** 'Already paid another way: cheque handed over on 3 December' */
export const leaveOutText = (
  reason: LeaveOutReason,
  note: string | null,
): string => {
  if (reason === 'other') return note ?? LEAVE_OUT_LABELS.other;
  return note
    ? `${LEAVE_OUT_LABELS[reason]}: ${note}`
    : LEAVE_OUT_LABELS[reason];
};

/** Why this payment can't go into a new file, or null when it can. The first reason that applies. */
export function leftOutReason(
  p: PaymentCandidate,
): { code: LeftOutCode; reason: string } | null {
  if (p.inFile !== null) {
    return {
      code: 'in_file',
      reason: `Already in file ${formatBankFileId(p.inFile)}`,
    };
  }
  if (p.leftOut) {
    return {
      code: 'left_out',
      reason: leaveOutText(p.leftOut.reason, p.leftOut.note),
    };
  }
  if (p.state === 'legacy') {
    return { code: 'legacy', reason: 'Old record, kept for reading only' };
  }
  if (p.state === 'draft') {
    return { code: 'not_processed', reason: 'Not processed yet' };
  }
  // The method now says nothing about an old payment: it may have been handed over in cash.
  if (p.processedMethod === null && !p.added) {
    return {
      code: 'not_recorded',
      reason: 'Payment method was not recorded',
    };
  }
  if (p.processedMethod !== null && p.processedMethod !== p.method) {
    return {
      code: 'method_changed',
      reason: `Payment method changed from ${p.processedMethod} to ${p.method} since it was processed`,
    };
  }
  if (p.method === 'cash') return { code: 'cash', reason: 'Paid in cash' };
  if (p.cents <= 0) {
    return { code: 'not_positive', reason: 'Nothing to pay (Rs. 0 or less)' };
  }
  const missing = [
    ['payee name', p.payeeName],
    ['bank', p.bankName],
    ['branch', p.bankBranch],
    ['account number', p.accountNumber],
  ]
    .filter(([, v]) => !v)
    .map(([label]) => label);
  if (missing.length > 0) {
    return {
      code: 'missing_details',
      reason: `Missing bank details: ${missing.join(', ')}`,
    };
  }
  if (!/^\d+$/.test(p.accountNumber)) {
    return {
      code: 'bad_account',
      reason: 'The account number has something other than digits',
    };
  }
  return null;
}

/**
 * Why a payment whose method wasn't recorded can't be added by hand either, or null when it can.
 * Adding only answers "how was it meant to be paid?"; every other rule still applies.
 */
export function addRefusal(p: PaymentCandidate): string | null {
  const why = leftOutReason(p);
  if (!why) return 'This payment already goes into the file.';
  if (why.code !== 'not_recorded') return why.reason;
  return (
    leftOutReason({ ...p, added: { id: 0, note: '', by: '', at: new Date(0) } })
      ?.reason ?? null
  );
}

/** Splits a month's payments into the file's lines and the left-out list, both by payee name. */
export function splitPayments(all: PaymentCandidate[]): {
  included: PaymentCandidate[];
  leftOut: LeftOutPayment[];
} {
  const sorted = [...all].sort(
    (a, b) =>
      a.payeeName.localeCompare(b.payeeName) ||
      a.sourceId.localeCompare(b.sourceId),
  );
  const included: PaymentCandidate[] = [];
  const leftOut: LeftOutPayment[] = [];
  for (const payment of sorted) {
    const why = leftOutReason(payment);
    if (why) leftOut.push({ payment, ...why });
    else included.push(payment);
  }
  return { included, leftOut };
}

/**
 * True when free text repeats one of these account numbers, with or without spaces or dashes.
 * Notes and reasons are shown in the audit log and the left-out sheet, which never carry one.
 */
export function mentionsAccount(text: string, accounts: string[]): boolean {
  const digits = text.replace(/[\s\-.]/g, '');
  return accounts.some((a) => {
    const n = a.replace(/\D/g, '');
    return n.length >= 5 && digits.includes(n);
  });
}

/** Why no file can be made for this month, or null. */
export function monthRefusal(
  month: string,
  startMonth: string | null,
): string | null {
  if (!startMonth) {
    return 'No bank payment file can be made yet. The Administrator has to set the start month first, because payments from earlier months may already have been paid by hand.';
  }
  if (month < startMonth) {
    return `Bank payment files start from ${keyToLabel(startMonth)}. Payments from earlier months may already have been paid by hand.`;
  }
  return null;
}
