import { inflateRawSync } from 'node:zlib';
import {
  buildCsv,
  buildWorkbook,
  COLUMNS,
  safeText,
  type FileLine,
} from './bank-file-layout';

const line = (over: Partial<FileLine> = {}): FileLine => ({
  payeeName: 'Test Owner',
  bankName: 'Example Bank',
  bankBranch: 'Example Branch',
  accountNumber: '0001234567',
  cents: 1234560,
  reference: 'SET-1',
  ...over,
});

/** The parts of a zip, read back through its central directory. */
function unzip(buf: Buffer): Record<string, string> {
  const out: Record<string, string> = {};
  const end = buf.length - 22;
  expect(buf.readUInt32LE(end)).toBe(0x06054b50);
  let at = buf.readUInt32LE(end + 16);
  for (let i = 0; i < buf.readUInt16LE(end + 10); i++) {
    expect(buf.readUInt32LE(at)).toBe(0x02014b50);
    const size = buf.readUInt32LE(at + 20);
    const nameLength = buf.readUInt16LE(at + 28);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLength);
    const data = local + 30 + buf.readUInt16LE(local + 26);
    out[name] = inflateRawSync(buf.subarray(data, data + size)).toString();
    at += 46 + nameLength;
  }
  return out;
}

const DANGEROUS = [
  '=1+1',
  '+94771234567',
  '-5',
  '@SUM(A1)',
  '\t=1',
  '\r=1',
  '\n=1',
];

describe('CSV', () => {
  it('has the header and one row per payment, and nothing else', () => {
    expect(buildCsv([line(), line({ cents: 5 })]).toString()).toBe(
      'Payee name,Bank,Branch,Account number,Amount,Reference\r\n' +
        'Test Owner,Example Bank,Example Branch,0001234567,12345.60,SET-1\r\n' +
        'Test Owner,Example Bank,Example Branch,0001234567,0.05,SET-1\r\n',
    );
  });

  it.each(DANGEROUS)('makes %j plain text', (s) => {
    expect(safeText(s)).toBe(`'${s}`);
    const csv = buildCsv([line({ payeeName: s })]).toString();
    const cell = csv.slice(csv.indexOf('\r\n') + 2);
    expect(cell).toMatch(/^"?'/);
  });

  it('leaves ordinary text alone and quotes commas and quotes', () => {
    expect(safeText('K. Perera')).toBe('K. Perera');
    expect(buildCsv([line({ payeeName: 'Perera, "K"' })]).toString()).toContain(
      '"Perera, ""K""",Example Bank',
    );
  });
});

describe('Excel', () => {
  const sheets = (...args: Parameters<typeof buildWorkbook>) => {
    const parts = unzip(buildWorkbook(...args));
    return {
      parts,
      payments: parts['xl/worksheets/sheet1.xml'],
      leftOut: parts['xl/worksheets/sheet2.xml'],
    };
  };

  it('keeps account numbers as text and amounts as exact numbers', () => {
    const { payments } = sheets([line()], []);
    expect(payments).toContain(
      't="inlineStr"><is><t xml:space="preserve">0001234567</t>',
    );
    expect(payments).toContain('<v>12345.60</v>');
  });

  it('never writes a formula, whatever the text is', () => {
    const { parts, payments } = sheets(
      DANGEROUS.map((s) => line({ payeeName: s })),
      [{ name: '=1+1', cents: 100, reason: '=2+2' }],
    );
    for (const xml of Object.values(parts)) expect(xml).not.toMatch(/<f[ >]/);
    expect(payments).toContain('>=1+1</t>');
  });

  it('puts only name, amount and reason on the second sheet', () => {
    const { payments, leftOut } = sheets(
      [line()],
      [
        { name: 'Owner B', cents: 250, reason: 'Paid in cash' },
        { name: 'Owner C', cents: null, reason: 'Not processed yet' },
      ],
    );
    const text = [...leftOut.matchAll(/<t [^>]*>([^<]*)<|<v>([^<]*)</g)].map(
      (m) => m[1] ?? m[2],
    );
    expect(text).toEqual([
      ...['Name', 'Amount', 'Reason'],
      ...['Owner B', '2.50', 'Paid in cash'],
      ...['Owner C', 'Not final', 'Not processed yet'],
    ]);
    expect(payments).not.toContain('Owner B');
  });

  it('escapes XML and drops control characters', () => {
    const { payments } = sheets([line({ payeeName: 'A & <B> "C"\u0001' })], []);
    expect(payments).toContain('A &amp; &lt;B&gt; &quot;C&quot;</t>');
  });

  it('gives the same bytes for the same payments', () => {
    expect(buildWorkbook([line()], [])).toEqual(buildWorkbook([line()], []));
  });
});

it('has the columns the bank file needs', () => {
  expect(COLUMNS.map((c) => c.header)).toEqual([
    'Payee name',
    'Bank',
    'Branch',
    'Account number',
    'Amount',
    'Reference',
  ]);
});
