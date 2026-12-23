import {
  DEFAULT_SECURITY_SETTINGS,
  securitySettingsFrom,
} from '../auth/security-settings';
import {
  applySettingPatch,
  changedFields,
  stableJson,
} from './settings-schema';

describe('settings schema (System Settings Part 2)', () => {
  it('security: whole numbers inside each range, inclusive', () => {
    const ok = (p: Record<string, unknown>) =>
      applySettingPatch('security', p, undefined).ok;
    expect(ok({ portalIdleMinutes: 5 })).toBe(true);
    expect(ok({ portalIdleMinutes: 240 })).toBe(true);
    expect(ok({ portalIdleMinutes: 4 })).toBe(false);
    expect(ok({ agentSessionDays: 7 })).toBe(true);
    expect(ok({ agentSessionDays: 90 })).toBe(true);
    expect(ok({ agentSessionDays: 6 })).toBe(false);
    expect(ok({ tempPasswordHours: 1 })).toBe(true);
    expect(ok({ tempPasswordHours: 168 })).toBe(true);
    expect(ok({ tempPasswordHours: 169 })).toBe(false);
    expect(ok({ tempPasswordHours: '72' })).toBe(false);
  });

  it('the refusal names the setting and its range', () => {
    expect(
      applySettingPatch('security', { portalIdleMinutes: 300 }, undefined),
    ).toEqual({
      ok: false,
      error:
        'Sign out after inactivity (minutes) must be a whole number from 5 to 240.',
    });
  });

  it('reading falls back per field (missing, wrong or out of range → default)', () => {
    expect(securitySettingsFrom(undefined)).toEqual(DEFAULT_SECURITY_SETTINGS);
    expect(
      securitySettingsFrom({
        portalIdleMinutes: 15,
        agentSessionDays: 1000,
        tempPasswordHours: 'x',
      }),
    ).toEqual({
      portalIdleMinutes: 15,
      agentSessionDays: 30,
      tempPasswordHours: 72,
    });
  });

  it('stableJson ignores key order; changedFields lists what differs', () => {
    expect(stableJson({ a: 1, b: { c: 2, d: 3 } })).toBe(
      stableJson({ b: { d: 3, c: 2 }, a: 1 }),
    );
    expect(changedFields({ a: 1, b: 2 }, { a: 1, b: 3, c: 4 }).sort()).toEqual([
      'b',
      'c',
    ]);
  });

  it('factory details and other screens’ keys are not written here', () => {
    expect(applySettingPatch('dispatch', {}, undefined).ok).toBe(false);
  });

  it('advance limits: salary maximum and % of gross, estate maximum — each in range', () => {
    const pay = (patch: Record<string, unknown>) =>
      applySettingPatch('payroll', patch, { standardHoursPerDay: 8 });
    expect(pay({ advanceMaxAmount: 50000, advanceMaxPctOfGross: 50 })).toEqual({
      ok: true,
      value: {
        standardHoursPerDay: 8,
        advanceMaxAmount: 50000,
        advanceMaxPctOfGross: 50,
      },
    });
    expect(pay({ advanceMaxAmount: 1 }).ok).toBe(true);
    expect(pay({ advanceMaxAmount: 10_000_000 }).ok).toBe(true);
    expect(pay({ advanceMaxAmount: 0 })).toEqual({
      ok: false,
      error:
        'The salary advance maximum amount must be an amount from Rs. 1 to Rs. 10,000,000.',
    });
    expect(pay({ advanceMaxAmount: 10_000_001 }).ok).toBe(false);
    expect(pay({ advanceMaxAmount: '50000' }).ok).toBe(false);
    expect(pay({ advanceMaxPctOfGross: 100 }).ok).toBe(true);
    expect(pay({ advanceMaxPctOfGross: 0 }).ok).toBe(false);
    expect(pay({ advanceMaxPctOfGross: 101 }).ok).toBe(false);
    expect(pay({ advanceMaxPctOfGross: 50.5 }).ok).toBe(false);
    const est = (patch: unknown, stored?: unknown) =>
      applySettingPatch('estateAdvances', patch, stored);
    expect(est({ maxAmount: 100000 }).ok).toBe(true);
    expect(est({ maxAmount: 0 }).ok).toBe(false);
  });

  it('an estate advances patch keeps the deduction order and cap; it can’t change them', () => {
    const stored = {
      deductionCapPct: 50,
      deductionOrder: ['transport', 'fertilizer', 'advances'],
      maxAmount: 100000,
    };
    expect(
      applySettingPatch(
        'estateAdvances',
        { ...stored, maxAmount: 80000 },
        stored,
      ),
    ).toEqual({ ok: true, value: { ...stored, maxAmount: 80000 } });
    expect(
      applySettingPatch('estateAdvances', { maxAmount: 80000 }, stored),
    ).toEqual({
      ok: true,
      value: { ...stored, maxAmount: 80000 },
    });
    expect(
      applySettingPatch(
        'estateAdvances',
        { deductionOrder: ['advances', 'transport', 'fertilizer'] },
        stored,
      ),
    ).toEqual({
      ok: false,
      error: 'Estate owner advances has no setting "deductionOrder".',
    });
  });
});
