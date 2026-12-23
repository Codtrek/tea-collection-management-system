import { BadRequestException } from '@nestjs/common';
import {
  estateAdvanceLimit,
  parseLimitAmount,
  estateSelfIssueCheck,
  salaryAdvanceLimit,
  salaryCap,
  SELF_ISSUE_MESSAGE,
  type SalaryLimitFacts,
} from './advance-limits';

/* Advance issuing limits (Salary-Advances-Addendum §6, Estate-Owner-Advances-Addendum §4.8). */

const S = { advanceMaxAmount: 50_000, advanceMaxPctOfGross: 50 };
const salary = (patch: Partial<SalaryLimitFacts> = {}): SalaryLimitFacts => ({
  employeeName: 'K. Perera',
  employeeStatus: 'Active',
  lastGross: { amountRs: 65_000, period: 'November 2026' },
  otherOpen: [],
  ...patch,
});

describe('salary advance limit', () => {
  it('the lower of Rs. 50,000 and 50% of the last processed gross, said with the numbers', () => {
    const v = salaryAdvanceLimit(salary(), S);
    expect(v).toEqual({
      ok: true,
      limitRs: 32_500,
      limitText:
        'You can request up to Rs. 32,500: 50% of last processed gross Rs. 65,000 (November 2026).',
      refusal: null,
    });
  });

  it('a high gross is capped by the fixed maximum, and says what 50% would have been', () => {
    const v = salaryAdvanceLimit(
      salary({ lastGross: { amountRs: 140_000, period: 'November 2026' } }),
      S,
    );
    expect(v.limitRs).toBe(50_000);
    expect(v.limitText).toBe(
      'You can request up to Rs. 50,000: the maximum for a salary advance (50% of last processed gross Rs. 140,000 (November 2026) would be Rs. 70,000).',
    );
  });

  it('no processed payroll yet: the fixed maximum only', () => {
    const v = salaryAdvanceLimit(salary({ lastGross: null }), S);
    expect(v.limitRs).toBe(50_000);
    expect(v.limitText).toContain('no processed payroll yet');
  });

  describe('boundaries', () => {
    it('exactly the limit is allowed; one cent over is refused, naming the rule and the numbers', () => {
      expect(salaryAdvanceLimit(salary({ amountRs: 32_500 }), S).ok).toBe(true);
      const over = salaryAdvanceLimit(salary({ amountRs: 32_500.01 }), S);
      expect(over).toMatchObject({
        ok: false,
        limitRs: 32_500,
        limitText: null,
      });
      expect(over.refusal).toEqual({
        rule: 'cap',
        message:
          'Over the limit: limit is Rs. 32,500, 50% of last processed gross Rs. 65,000 (November 2026).',
      });
    });

    it('50% of an odd gross rounds DOWN to whole rupees', () => {
      expect(salaryCap({ amountRs: 65_001, period: 'x' }, S).limitRs).toBe(
        32_500,
      );
      expect(salaryCap({ amountRs: 33_333.33, period: 'x' }, S).limitRs).toBe(
        16_666,
      );
    });

    it('a gross of exactly Rs. 100,000 ties both rules: worded as the fixed maximum', () => {
      const c = salaryCap({ amountRs: 100_000, period: 'November 2026' }, S);
      expect(c.limitRs).toBe(50_000);
      expect(c.basis).toMatch(/^the maximum for a salary advance/);
    });

    it('the figures come from the settings (placeholders), not the code', () => {
      const v = salaryAdvanceLimit(salary(), {
        advanceMaxAmount: 20_000,
        advanceMaxPctOfGross: 40,
      });
      expect(v.limitRs).toBe(20_000);
    });
  });

  it('only Active employees', () => {
    for (const status of ['Suspended', 'Inactive']) {
      expect(
        salaryAdvanceLimit(salary({ employeeStatus: status, amountRs: 1 }), S)
          .refusal,
      ).toEqual({
        rule: 'inactive',
        message: `K. Perera is ${status} — only Active employees can get an advance.`,
      });
    }
  });

  it('one open advance at a time — an approved one with a balance, or a pending request', () => {
    expect(
      salaryAdvanceLimit(
        salary({
          otherOpen: [
            { id: 'EMP-ADV-0230', pending: false, remainingRs: 12_000 },
          ],
        }),
        S,
      ).refusal,
    ).toEqual({
      rule: 'one_open',
      message:
        'K. Perera already has an open advance (EMP-ADV-0230, Rs. 12,000 left). One open advance at a time.',
    });
    expect(
      salaryAdvanceLimit(
        salary({
          otherOpen: [{ id: 'EMP-ADV-0231', pending: true, remainingRs: 0 }],
        }),
        S,
      ).refusal?.message,
    ).toContain('(EMP-ADV-0231, waiting for a decision)');
  });

  it('rule order: inactive before one-open before the cap', () => {
    const all = salary({
      employeeStatus: 'Suspended',
      otherOpen: [{ id: 'EMP-ADV-0230', pending: false, remainingRs: 1 }],
      amountRs: 999_999,
    });
    expect(salaryAdvanceLimit(all, S).refusal?.rule).toBe('inactive');
    expect(
      salaryAdvanceLimit({ ...all, employeeStatus: 'Active' }, S).refusal?.rule,
    ).toBe('one_open');
    expect(
      salaryAdvanceLimit({ ...all, employeeStatus: 'Active', otherOpen: [] }, S)
        .refusal?.rule,
    ).toBe('cap');
  });

  describe('existing (grandfathered) advances', () => {
    it('an approved advance over a new limit is not re-checked: it only blocks a NEW request', () => {
      // EMP-ADV-0100 (Rs. 80,000, approved before the limits) is still being recovered
      const blocking = {
        id: 'EMP-ADV-0100',
        pending: false,
        remainingRs: 60_000,
      };
      const v = salaryAdvanceLimit(
        salary({ otherOpen: [blocking], amountRs: 5_000 }),
        S,
      );
      expect(v.refusal?.rule).toBe('one_open');
      expect(v.refusal?.message).toContain('Rs. 60,000 left');
    });

    it('a fully recovered advance is not open, so a new request is allowed', () => {
      // the caller lists only advances with a balance (or Pending); a recovered one is left out
      expect(
        salaryAdvanceLimit(salary({ otherOpen: [], amountRs: 5_000 }), S).ok,
      ).toBe(true);
    });

    it('a Pending request made before the release is checked at approval with today’s numbers', () => {
      // approval leaves the request itself out of otherOpen and passes its amount
      const v = salaryAdvanceLimit(salary({ amountRs: 80_000 }), S);
      expect(v.refusal).toEqual({
        rule: 'cap',
        message:
          'Over the limit: limit is Rs. 32,500, 50% of last processed gross Rs. 65,000 (November 2026).',
      });
    });
  });

  it('without an amount (the form asking first) only the rules that need none are checked', () => {
    expect(salaryAdvanceLimit(salary(), S).ok).toBe(true);
  });
});

describe('estate owner advance limit', () => {
  const E = { maxAmount: 100_000 };
  const estate = { estateName: 'Kandy Estate', active: true, open: [] };

  it('the fixed maximum, with the form text', () => {
    expect(estateAdvanceLimit(estate, E)).toEqual({
      ok: true,
      limitRs: 100_000,
      limitText:
        'You can issue up to Rs. 100,000: the maximum for an estate advance.',
      refusal: null,
    });
  });

  it('boundaries: exactly the maximum is allowed; above it is refused with the numbers', () => {
    expect(estateAdvanceLimit({ ...estate, amountRs: 100_000 }, E).ok).toBe(
      true,
    );
    expect(
      estateAdvanceLimit({ ...estate, amountRs: 100_000.01 }, E).refusal,
    ).toEqual({
      rule: 'cap',
      message:
        'Over the limit: limit is Rs. 100,000, the maximum for an estate advance.',
    });
  });

  it('one open advance per estate (an advance with a balance left), like settlements', () => {
    expect(
      estateAdvanceLimit(
        {
          ...estate,
          open: [{ id: 'EADV-2026-0031', pending: false, remainingRs: 8_000 }],
          amountRs: 1,
        },
        E,
      ).refusal,
    ).toEqual({
      rule: 'one_open',
      message:
        'Kandy Estate already has an advance being recovered (EADV-2026-0031, Rs. 8,000 left). One open advance per estate.',
    });
  });

  it('an inactive estate is refused first', () => {
    expect(
      estateAdvanceLimit({ ...estate, active: false, amountRs: 999_999 }, E)
        .refusal?.rule,
    ).toBe('inactive');
  });

  it('an existing advance over a new maximum is not re-checked; it only blocks a new one', () => {
    const v = estateAdvanceLimit(
      {
        ...estate,
        open: [{ id: 'EADV-2026-0001', pending: false, remainingRs: 150_000 }],
        amountRs: 10_000,
      },
      E,
    );
    expect(v.refusal?.rule).toBe('one_open');
  });
});

describe('no self-issue: an officer can’t issue an advance to an estate he owns', () => {
  it('the issuer is the owner’s own login', () => {
    expect(
      estateSelfIssueCheck({ userId: 7, nic: null }, { sub: 7, nic: null }),
    ).toEqual({
      blocked: true,
      reason: SELF_ISSUE_MESSAGE,
      identityChecked: false,
    });
  });

  it('the same NIC, written in the old and new formats (and with case / spaces)', () => {
    expect(
      estateSelfIssueCheck(
        { userId: 40, nic: '853202937v ' },
        { sub: 2, nic: '198532002937' },
      ),
    ).toEqual({
      blocked: true,
      reason: SELF_ISSUE_MESSAGE,
      identityChecked: true,
    });
  });

  it('different people: allowed, and the NIC check did run', () => {
    expect(
      estateSelfIssueCheck(
        { userId: 40, nic: '198532002937' },
        { sub: 2, nic: '199012345678' },
      ),
    ).toEqual({ blocked: false, reason: null, identityChecked: true });
  });

  it('a missing NIC on either side: allowed, but flagged as not checked by NIC', () => {
    for (const [owner, issuer] of [
      [null, '199012345678'],
      ['198532002937', null],
      ['not-a-nic', '199012345678'],
    ]) {
      expect(
        estateSelfIssueCheck(
          { userId: 40, nic: owner },
          { sub: 2, nic: issuer },
        ),
      ).toEqual({ blocked: false, reason: null, identityChecked: false });
    }
  });
});

describe('parseLimitAmount (the ?amount= of the read endpoints)', () => {
  it('no amount → undefined; a positive number passes; anything else is a 400', () => {
    expect(parseLimitAmount(undefined)).toBeUndefined();
    expect(parseLimitAmount('')).toBeUndefined();
    expect(parseLimitAmount('32500.5')).toBe(32500.5);
    for (const bad of ['0', '-1', 'abc', 'Infinity']) {
      expect(() => parseLimitAmount(bad)).toThrow(BadRequestException);
    }
  });
});
