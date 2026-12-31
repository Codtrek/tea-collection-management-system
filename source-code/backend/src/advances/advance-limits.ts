/**
 * Advance ISSUING limits (System Settings Part 2, PR 2; Salary-Advances-Addendum §6,
 * Estate-Owner-Advances-Addendum §4.8). One function per advance type, used by every path that
 * can create money owed: the salary request AND its approval, the estate issue, and the read
 * endpoints the forms show ("You can request up to …") — the portal never works a limit out.
 *
 * These are different from the deduction caps (payroll.advanceDeductionCapPct,
 * estateAdvances.deductionCapPct), which limit RECOVERY per period.
 *
 * The figures (Rs. 50,000, 50% of gross, Rs. 100,000) are PLACEHOLDERS until the factory
 * confirms them; they live in each factory's own settings. The rules themselves (Active only,
 * one open advance) are fixed.
 *
 * Existing advances are never re-checked: an approved or recovering advance stays valid even
 * when it is over a new limit (it only counts as "the open advance" for a new request). A
 * Pending salary request is not money yet, so approval checks it again with today's numbers.
 * Pure; tested in advance-limits.spec.ts.
 */
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { normalizeNic } from '../employees/advance-schedule';

export type AdvanceLimitRule = 'inactive' | 'one_open' | 'cap';

export interface AdvanceLimitVerdict {
  ok: boolean;
  /** the most that may be requested / issued now; null when a rule refuses before the cap */
  limitRs: number | null;
  /** for the form: "You can request up to Rs. 32,500: …"; null when refused */
  limitText: string | null;
  refusal: { rule: AdvanceLimitRule; message: string } | null;
}

/** An advance that still counts as open (another one may not be requested or issued). */
export interface OpenAdvanceFact {
  id: string;
  /** a salary request still waiting for a decision (nothing owed yet) */
  pending: boolean;
  remainingRs: number;
}

export interface SalaryLimitFacts {
  employeeName: string;
  employeeStatus: string;
  /** the latest processed payroll row with a gross above 0; null = none yet */
  lastGross: { amountRs: number; period: string } | null;
  /** the employee's OTHER open advances (the one being approved is left out by the caller) */
  otherOpen: OpenAdvanceFact[];
  /** left out when the form asks for the limit before an amount is typed */
  amountRs?: number;
}

export interface SalaryLimitSettings {
  advanceMaxAmount: number;
  advanceMaxPctOfGross: number;
}

export interface EstateLimitFacts {
  estateName: string;
  active: boolean;
  /** the estate's advances with a balance left */
  open: OpenAdvanceFact[];
  amountRs?: number;
}

export interface EstateLimitSettings {
  maxAmount: number;
}

/** "Rs. 32,500" / "Rs. 1,250.50" — the portal's money format. */
export const rs = (n: number): string =>
  `Rs. ${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

const refuse = (
  rule: AdvanceLimitRule,
  message: string,
  limitRs: number | null = null,
): AdvanceLimitVerdict => ({
  ok: false,
  limitRs,
  limitText: null,
  refusal: { rule, message },
});

const openText = (a: OpenAdvanceFact) =>
  a.pending
    ? `${a.id}, waiting for a decision`
    : `${a.id}, ${rs(a.remainingRs)} left`;

/** The salary cap and why: the lower of the fixed maximum and a % of the last processed gross. */
export function salaryCap(
  lastGross: SalaryLimitFacts['lastGross'],
  s: SalaryLimitSettings,
): { limitRs: number; basis: string } {
  if (!lastGross) {
    return {
      limitRs: s.advanceMaxAmount,
      basis: 'the maximum for a salary advance (no processed payroll yet)',
    };
  }
  const ofGross = Math.floor(
    (lastGross.amountRs * s.advanceMaxPctOfGross) / 100,
  );
  const gross = `${s.advanceMaxPctOfGross}% of last processed gross ${rs(lastGross.amountRs)} (${lastGross.period})`;
  return ofGross < s.advanceMaxAmount
    ? { limitRs: ofGross, basis: gross }
    : {
        limitRs: s.advanceMaxAmount,
        basis: `the maximum for a salary advance (${gross} would be ${rs(ofGross)})`,
      };
}

/**
 * A salary advance (request, and again at approval): Active only → one open advance at a time →
 * the cap. The first rule that fails is the answer.
 */
export function salaryAdvanceLimit(
  f: SalaryLimitFacts,
  s: SalaryLimitSettings,
): AdvanceLimitVerdict {
  if (f.employeeStatus !== 'Active') {
    return refuse(
      'inactive',
      `${f.employeeName} is ${f.employeeStatus} — only Active employees can get an advance.`,
    );
  }
  const open = f.otherOpen[0];
  if (open) {
    return refuse(
      'one_open',
      `${f.employeeName} already has an open advance (${openText(open)}). One open advance at a time.`,
    );
  }
  const { limitRs, basis } = salaryCap(f.lastGross, s);
  if (f.amountRs !== undefined && f.amountRs > limitRs) {
    return refuse(
      'cap',
      `Over the limit: limit is ${rs(limitRs)}, ${basis}.`,
      limitRs,
    );
  }
  return {
    ok: true,
    limitRs,
    limitText: `You can request up to ${rs(limitRs)}: ${basis}.`,
    refusal: null,
  };
}

/**
 * An estate owner advance (issuing is the decision — there is no approval step): Active estate
 * → one open advance per estate → the fixed maximum. The 50%-of-average-net check stays a
 * warning on the form and is not part of this.
 */
export function estateAdvanceLimit(
  f: EstateLimitFacts,
  s: EstateLimitSettings,
): AdvanceLimitVerdict {
  if (!f.active) {
    return refuse(
      'inactive',
      `${f.estateName} is inactive — inactive estates can’t receive advances.`,
    );
  }
  const open = f.open[0];
  if (open) {
    return refuse(
      'one_open',
      `${f.estateName} already has an advance being recovered (${openText(open)}). One open advance per estate.`,
    );
  }
  const basis = 'the maximum for an estate advance';
  if (f.amountRs !== undefined && f.amountRs > s.maxAmount) {
    return refuse(
      'cap',
      `Over the limit: limit is ${rs(s.maxAmount)}, ${basis}.`,
      s.maxAmount,
    );
  }
  return {
    ok: true,
    limitRs: s.maxAmount,
    limitText: `You can issue up to ${rs(s.maxAmount)}: ${basis}.`,
    refusal: null,
  };
}

export interface SelfIssueCheck {
  blocked: boolean;
  reason: string | null;
  /** false when a NIC was missing on either side, so only the same-login rule could run */
  identityChecked: boolean;
}

export const SELF_ISSUE_MESSAGE =
  'You can’t issue an advance to an estate you own.';

/**
 * Nobody issues an advance to their own estate: blocked when the issuer IS the owner's login, or
 * when the issuer's NIC (factory_employees) is the owner's NIC (tea_estate_owners), compared in
 * the 12-digit form — the same rule as salary self-approval.
 */
export function estateSelfIssueCheck(
  owner: { userId: number | null; nic: string | null },
  issuer: { sub?: number; nic?: string | null },
): SelfIssueCheck {
  const a = normalizeNic(issuer.nic);
  const o = normalizeNic(owner.nic);
  const identityChecked = !!(a && o);
  if (issuer.sub !== undefined && owner.userId === issuer.sub) {
    return { blocked: true, reason: SELF_ISSUE_MESSAGE, identityChecked };
  }
  if (identityChecked && a === o) {
    return { blocked: true, reason: SELF_ISSUE_MESSAGE, identityChecked };
  }
  return { blocked: false, reason: null, identityChecked };
}

export const ADVANCE_LIMIT = 'ADVANCE_LIMIT';
export const SELF_ISSUE = 'SELF_ISSUE';

/** 409 naming the rule and the numbers; nothing has been written. */
export function advanceLimitError(v: AdvanceLimitVerdict): ConflictException {
  return new ConflictException({
    statusCode: 409,
    code: ADVANCE_LIMIT,
    rule: v.refusal?.rule ?? null,
    limitRs: v.limitRs,
    message: v.refusal?.message ?? 'This advance is over the limit.',
  });
}

export function selfIssueError(): ForbiddenException {
  return new ForbiddenException({
    statusCode: 403,
    code: SELF_ISSUE,
    message: SELF_ISSUE_MESSAGE,
  });
}

/** The `?amount=` of the limit read endpoints: left out → no amount; otherwise above 0. */
export function parseLimitAmount(amount?: string): number | undefined {
  if (amount === undefined || amount === '') return undefined;
  const n = Number(amount);
  if (!(Number.isFinite(n) && n > 0)) {
    throw new BadRequestException('amount must be a number above 0.');
  }
  return n;
}
