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
    expect(applySettingPatch('estateAdvances', {}, undefined).ok).toBe(false);
  });
});
