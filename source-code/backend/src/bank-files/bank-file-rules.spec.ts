import {
  addRefusal,
  centsToAmount,
  formatBankFileId,
  leaveOutText,
  leftOutReason,
  mentionsAccount,
  monthRefusal,
  splitPayments,
  sumCents,
  toCents,
  type PaymentCandidate,
} from './bank-file-rules';

const payment = (over: Partial<PaymentCandidate> = {}): PaymentCandidate => ({
  sourceId: 'SET-1',
  personId: 1,
  payeeName: 'Test Owner',
  description: 'Test Estate (EST-0001)',
  cents: 1234567,
  state: 'final',
  amountKnown: true,
  method: 'bank',
  processedMethod: 'bank',
  bankName: 'Example Bank',
  bankBranch: 'Example Branch',
  accountNumber: '0001234567',
  inFile: null,
  added: null,
  leftOut: null,
  ...over,
});
const held = {
  id: 4,
  reason: 'paid_another_way' as const,
  note: 'cheque on 3 December',
  by: 'A',
  at: new Date(),
};

const added = { id: 5, note: 'Checked: not paid yet', by: 'A', at: new Date() };

describe('which payments go into a bank file', () => {
  it('takes a final, bank-paid, positive payment with full details', () => {
    expect(leftOutReason(payment())).toBeNull();
    // an old one whose method wasn't recorded, added by hand
    expect(leftOutReason(payment({ processedMethod: null, added }))).toBeNull();
    expect(leftOutReason(payment({ cents: 1 }))).toBeNull();
  });

  it.each([
    ['in_file', { inFile: 12 }, 'Already in file BF-00012'],
    [
      'left_out',
      { leftOut: held },
      'Already paid another way: cheque on 3 December',
    ],
    ['legacy', { state: 'legacy' }, 'Old record, kept for reading only'],
    ['not_processed', { state: 'draft' }, 'Not processed yet'],
    ['cash', { method: 'cash', processedMethod: 'cash' }, 'Paid in cash'],
    [
      'not_recorded',
      { processedMethod: null },
      'Payment method was not recorded',
    ],
    [
      'not_recorded',
      { method: 'cash', processedMethod: null },
      'Payment method was not recorded',
    ],
    // added by hand, then the payee moved to cash
    ['cash', { method: 'cash', processedMethod: null, added }, 'Paid in cash'],
    [
      'method_changed',
      { processedMethod: 'cash', added },
      'Payment method changed from cash to bank since it was processed',
    ],
    [
      'method_changed',
      { method: 'cash' },
      'Payment method changed from bank to cash since it was processed',
    ],
    [
      'method_changed',
      { processedMethod: 'cash' },
      'Payment method changed from cash to bank since it was processed',
    ],
    ['not_positive', { cents: 0 }, 'Nothing to pay (Rs. 0 or less)'],
    ['not_positive', { cents: -500 }, 'Nothing to pay (Rs. 0 or less)'],
    ['missing_details', { bankName: '' }, 'Missing bank details: bank'],
    [
      'missing_details',
      { bankBranch: '', accountNumber: '' },
      'Missing bank details: branch, account number',
    ],
    ['missing_details', { payeeName: '' }, 'Missing bank details: payee name'],
    [
      'bad_account',
      { accountNumber: '=1+1' },
      'The account number has something other than digits',
    ],
    [
      'bad_account',
      { accountNumber: '12-34 5' },
      'The account number has something other than digits',
    ],
  ] as Array<[string, Partial<PaymentCandidate>, string]>)(
    'leaves out %s %j',
    (code, over, reason) => {
      expect(leftOutReason(payment(over))).toEqual({ code, reason });
    },
  );

  it.each([
    [{ processedMethod: null }, null],
    // the answer to "how was it meant to be paid?" is recorded: nobody can change it by hand
    [
      { processedMethod: 'cash' },
      'Payment method changed from cash to bank since it was processed',
    ],
    [{ processedMethod: 'cash', method: 'cash' }, 'Paid in cash'],
    // every other rule still applies
    [{ processedMethod: null, method: 'cash' }, 'Paid in cash'],
    [{ processedMethod: null, cents: 0 }, 'Nothing to pay (Rs. 0 or less)'],
    [
      { processedMethod: null, accountNumber: '' },
      'Missing bank details: account number',
    ],
    [{ processedMethod: null, inFile: 3 }, 'Already in file BF-00003'],
    [{ processedMethod: null, state: 'draft' }, 'Not processed yet'],
    [
      { processedMethod: null, state: 'legacy' },
      'Old record, kept for reading only',
    ],
    [{}, 'This payment already goes into the file.'],
  ] as Array<[Partial<PaymentCandidate>, string | null]>)(
    'adding %j by hand: %s',
    (over, refusal) => {
      expect(addRefusal(payment(over))).toBe(refusal);
    },
  );

  it('splits without losing or repeating a payment, in payee order', () => {
    const all = [
      payment({ sourceId: 'c', payeeName: 'C' }),
      payment({ sourceId: 'x', payeeName: 'B', method: 'cash' }),
      payment({ sourceId: 'a2', payeeName: 'A' }),
      payment({ sourceId: 'a1', payeeName: 'A' }),
    ];
    const { included, leftOut } = splitPayments(all);
    expect(included.map((p) => p.sourceId)).toEqual(['a1', 'a2', 'c']);
    expect(leftOut.map((p) => p.payment.sourceId)).toEqual(['x']);
  });
});

describe('amounts', () => {
  it('adds whole cents, so a total is exact', () => {
    // 0.1 + 0.2 style sums drift in floating point; cents don't
    const many = Array.from({ length: 1000 }, () => ({
      cents: toCents('0.10'),
    }));
    expect(centsToAmount(sumCents(many))).toBe('100.00');
    expect(toCents('1234567.89')).toBe(123456789);
    expect(toCents(1.15)).toBe(115);
  });

  it.each([
    [0, '0.00'],
    [5, '0.05'],
    [1234560, '12345.60'],
    [-150, '-1.50'],
  ])('writes %d cents as %s', (c, s) => expect(centsToAmount(c)).toBe(s));
});

describe('text rules', () => {
  it('numbers files', () => expect(formatBankFileId(12)).toBe('BF-00012'));

  it('words a leave-out reason', () => {
    expect(leaveOutText('paid_another_way', null)).toBe(
      'Already paid another way',
    );
    expect(leaveOutText('on_hold', 'until Friday')).toBe(
      'On hold: until Friday',
    );
    expect(leaveOutText('other', 'moved abroad')).toBe('moved abroad');
  });

  it.each([
    ['paid to 0001234567', true],
    ['paid to 000-123-4567', true],
    ['paid to 0001 234 567.', true],
    ['cheque 55512', false],
    ['3 December 2026', false],
  ])('%s repeats the account number: %s', (text, yes) => {
    expect(mentionsAccount(text, ['0001234567'])).toBe(yes);
  });

  it('never matches an empty account number', () => {
    expect(mentionsAccount('anything', ['', '12'])).toBe(false);
  });
});

describe('start month', () => {
  it('refuses every month until it is set, and earlier ones after', () => {
    expect(monthRefusal('2026-11', null)).toMatch(/Administrator has to set/);
    expect(monthRefusal('2026-10', '2026-11')).toMatch(
      /start from November 2026/,
    );
    expect(monthRefusal('2026-11', '2026-11')).toBeNull();
    expect(monthRefusal('2027-01', '2026-11')).toBeNull();
  });
});
