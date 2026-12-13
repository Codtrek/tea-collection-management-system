import {
  DEFAULT_REAPPLY_WAIT_DAYS,
  formatDay,
  nextSupplierNo,
  normaliseSupplierNo,
  readReapplyWaitDays,
  reapplyDate,
  requestRefusal,
  waitingUntil,
} from './membership-rules';

const open = {
  name: 'Tea King',
  status: 'active' as const,
  acceptingNewSuppliers: true,
};
const now = new Date('2026-12-10T06:00:00Z');

describe('membership rules (Multi-Factory-Addendum §4)', () => {
  it('lets an estate ask an open factory it has no link with', () => {
    expect(requestRefusal(open, [], now)).toBeNull();
  });

  it('refuses an inactive factory and one not taking new suppliers', () => {
    expect(requestRefusal({ ...open, status: 'inactive' }, [], now)).toBe(
      "Tea King isn't open on the platform.",
    );
    expect(
      requestRefusal({ ...open, acceptingNewSuppliers: false }, [], now),
    ).toBe("Tea King isn't taking new suppliers right now.");
  });

  it('allows one pending or active link per estate per factory', () => {
    const link = (status: 'pending' | 'approved' | 'suspended') => [
      { status, reapplyAfter: null },
    ];
    expect(requestRefusal(open, link('pending'), now)).toMatch(/already asked/);
    expect(requestRefusal(open, link('approved'), now)).toMatch(
      /already supplies/,
    );
    expect(requestRefusal(open, link('suspended'), now)).toMatch(/paused/);
  });

  it('makes a rejected estate wait, then lets it ask again', () => {
    const until = reapplyDate(new Date('2026-12-01T06:00:00Z'), 14);
    const rejected = [{ status: 'rejected' as const, reapplyAfter: until }];
    expect(requestRefusal(open, rejected, now)).toBe(
      `Tea King turned this estate down. You can ask again on ${formatDay(until)}.`,
    );
    expect(formatDay(until)).toBe('15 Dec 2026');
    expect(
      requestRefusal(open, rejected, new Date('2026-12-15T07:00:00Z')),
    ).toBeNull();
  });

  it('left links never block a new request', () => {
    expect(
      requestRefusal(open, [{ status: 'left', reapplyAfter: null }], now),
    ).toBeNull();
  });

  it('waitingUntil takes the latest running wait only', () => {
    const a = new Date('2026-12-12T00:00:00Z');
    const b = new Date('2026-12-20T00:00:00Z');
    const past = new Date('2026-12-01T00:00:00Z');
    expect(
      waitingUntil(
        [
          { status: 'rejected', reapplyAfter: a },
          { status: 'rejected', reapplyAfter: b },
          { status: 'rejected', reapplyAfter: past },
        ],
        now,
      ),
    ).toEqual(b);
    expect(
      waitingUntil([{ status: 'rejected', reapplyAfter: past }], now),
    ).toBeNull();
  });

  it('reads the waiting period setting, falling back to 14 days', () => {
    expect(readReapplyWaitDays({ reapplyWaitDays: 7 })).toBe(7);
    expect(readReapplyWaitDays({ reapplyWaitDays: 0 })).toBe(0);
    for (const bad of [
      undefined,
      null,
      {},
      { reapplyWaitDays: -1 },
      { reapplyWaitDays: 2.5 },
      { reapplyWaitDays: '14' },
      { reapplyWaitDays: 400 },
    ]) {
      expect(readReapplyWaitDays(bad)).toBe(DEFAULT_REAPPLY_WAIT_DAYS);
    }
  });

  it('supplier numbers: trimmed, upper-cased, letters/digits/dashes up to 20', () => {
    expect(normaliseSupplierNo(' ab-12 ')).toBe('AB-12');
    expect(normaliseSupplierNo('0007')).toBe('0007');
    expect(normaliseSupplierNo('')).toBeNull();
    expect(normaliseSupplierNo('-12')).toBeNull();
    expect(normaliseSupplierNo('A B')).toBeNull();
    expect(normaliseSupplierNo('X'.repeat(21))).toBeNull();
  });

  it('suggests the next free number after the highest numeric one', () => {
    expect(nextSupplierNo([])).toBe('0001');
    expect(nextSupplierNo(['0002', '0042', 'AB-9', null])).toBe('0043');
    expect(nextSupplierNo(['9999'])).toBe('10000');
  });
});
