import {
  maskNic,
  registrationRefusal,
  releasedPhone,
} from './owner-registration-rules';

const at = (status: string, released = false) => ({ status, released });

describe('owner registration rules (which decision, in which state)', () => {
  it('verify: pending or rejected (an Officer can still verify after a rejection)', () => {
    expect(registrationRefusal('verify', at('pending'))).toBeNull();
    expect(registrationRefusal('verify', at('rejected'))).toBeNull();
    expect(registrationRefusal('verify', at('active'))).toMatch(
      /pending or rejected/,
    );
    expect(registrationRefusal('verify', at('suspended'))).not.toBeNull();
  });

  it('reject: pending only', () => {
    expect(registrationRefusal('reject', at('pending'))).toBeNull();
    expect(registrationRefusal('reject', at('rejected'))).not.toBeNull();
    expect(registrationRefusal('reject', at('active'))).not.toBeNull();
  });

  it('correct details: pending or rejected', () => {
    expect(registrationRefusal('correct', at('pending'))).toBeNull();
    expect(registrationRefusal('correct', at('rejected'))).toBeNull();
    expect(registrationRefusal('correct', at('active'))).not.toBeNull();
  });

  it('release: rejected only, once; a released registration can no longer change', () => {
    expect(registrationRefusal('release', at('rejected'))).toBeNull();
    expect(registrationRefusal('release', at('pending'))).toMatch(/rejected/);
    expect(registrationRefusal('release', at('rejected', true))).toMatch(
      /already released/,
    );
    for (const a of ['verify', 'reject', 'correct'] as const)
      expect(registrationRefusal(a, at('rejected', true))).toMatch(/released/);
  });

  it('a released phone is unique, never a real number, and fits users.phone (15)', () => {
    expect(releasedPhone(123)).toBe('RELEASED-000123');
    expect(releasedPhone(999999)).toHaveLength(15);
    expect(releasedPhone(1)).not.toBe(releasedPhone(2));
  });

  it('the NIC in the audit shows its last 4 only', () => {
    expect(maskNic('199012345678')).toBe('••••••••5678');
    expect(maskNic('901234567V')).toBe('••••••567V');
    expect(maskNic(null)).toBeNull();
  });
});
