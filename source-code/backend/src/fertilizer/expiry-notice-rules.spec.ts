import {
  expiryDedupeKey,
  expiryNotices,
  type ExpiryNoticeBatch,
} from './expiry-notice-rules';

/** #175: a Manager's inbox notice for a batch close to expiry — Fertilizer → Alerts' own rule. */

const TODAY = '2026-12-30';
const batch = (
  b: Partial<ExpiryNoticeBatch> & { id: number },
): ExpiryNoticeBatch => ({
  item: 'Urea Fertilizer',
  category: 'Fertilizer',
  quantityKg: '120.00',
  expiryDate: '2027-01-05',
  discarded: false,
  factoryId: 1,
  ...b,
});
const run = (batches: ExpiryNoticeBatch[], managerIds = [7]) =>
  expiryNotices({
    factoryId: 1,
    today: TODAY,
    windowDays: 30,
    batches,
    managerIds,
  });

describe('expiryNotices', () => {
  it('a batch in "use first" (≤ 7 days) gets one notice per Manager, saying so', () => {
    const out = run([batch({ id: 10 })], [7, 8]);
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual({
      userId: 7,
      factoryId: 1,
      title: 'Fertilizer batch expiring: Urea Fertilizer (FB-0010)',
      body: '120 kg of Urea Fertilizer in FB-0010 expires on 5 Jan 2027 (in 6 days). Use it first. See Fertilizer → Alerts.',
      refKey: 'FB-0010',
      dedupeKey: 'batch-expiry:10:2027-01-05:7',
    });
    expect(out[1].userId).toBe(8);
    expect(out[1].dedupeKey).toBe('batch-expiry:10:2027-01-05:8');
  });

  it('a batch in the expiring-soon window (8–30 days) is told to plan ahead', () => {
    const [n] = run([batch({ id: 11, expiryDate: '2027-01-20' })]);
    expect(n.body).toContain('(in 21 days). Plan to use it before then.');
  });

  it('beneficiary items are named as such', () => {
    const [n] = run([
      batch({
        id: 8,
        item: 'Rice',
        category: 'Beneficiary',
        quantityKg: '1500.00',
      }),
    ]);
    expect(n.title).toBe('Beneficiary item expiring: Rice (FB-0008)');
    expect(n.body).toMatch(/^1,500 kg of Rice/);
  });

  it('today and tomorrow read as words', () => {
    expect(run([batch({ id: 1, expiryDate: TODAY })])[0].body).toContain(
      '(today)',
    );
    expect(run([batch({ id: 2, expiryDate: '2026-12-31' })])[0].body).toContain(
      '(tomorrow)',
    );
  });

  it('none for expired, empty, discarded or far-off batches, or another factory’s', () => {
    expect(
      run([
        batch({ id: 1, expiryDate: '2026-12-29' }), // expired: Alerts' "Expired", not "close to"
        batch({ id: 2, quantityKg: '0.00' }), // empty
        batch({ id: 3, discarded: true }),
        batch({ id: 4, expiryDate: '2027-01-30' }), // 31 days: outside the 30-day window
        batch({ id: 5, factoryId: 2 }),
      ]),
    ).toEqual([]);
  });

  it('follows the factory’s window, like Alerts', () => {
    const b = batch({ id: 4, expiryDate: '2027-01-30' });
    expect(
      expiryNotices({
        factoryId: 1,
        today: TODAY,
        windowDays: 31,
        batches: [b],
        managerIds: [7],
      }),
    ).toHaveLength(1);
  });

  it('no Managers, no notices', () => {
    expect(run([batch({ id: 10 })], [])).toEqual([]);
  });

  it('the key is the same every day for the same batch and date, and new for a corrected date', () => {
    const b = batch({ id: 10 });
    const first = run([b])[0].dedupeKey;
    const nextDay = expiryNotices({
      factoryId: 1,
      today: '2026-12-31',
      windowDays: 30,
      batches: [b],
      managerIds: [7],
    })[0].dedupeKey;
    expect(nextDay).toBe(first);
    const corrected = run([{ ...b, expiryDate: '2027-01-06' }])[0].dedupeKey;
    expect(corrected).not.toBe(first);
    // the widest key still fits notifications.dedupe_key (varchar 80)
    expect(
      expiryDedupeKey(2147483647, '2027-01-06', 2147483647).length,
    ).toBeLessThanOrEqual(80);
  });
});
