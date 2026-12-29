import { centsToAmount } from './bank-file-rules';
import { buildXlsx, type XlsxCell } from './xlsx-writer';

/**
 * The bank payment file's format, all in this one place: change `COLUMNS` (and `CSV`) to match
 * the bank's real upload format once it is known. The payments are the only rows, so a bank
 * never reads a total or a note as a payment.
 */

export interface FileLine {
  payeeName: string;
  bankName: string;
  bankBranch: string;
  accountNumber: string;
  cents: number;
  reference: string;
}

export interface FileLeftOut {
  name: string;
  /** null: not final when the file was created */
  cents: number | null;
  reason: string;
}

interface LayoutColumn {
  header: string;
  /** Excel column width, in characters */
  width: number;
  value: (l: FileLine) => { text: string } | { cents: number };
}

export const COLUMNS: readonly LayoutColumn[] = [
  { header: 'Payee name', width: 32, value: (l) => ({ text: l.payeeName }) },
  { header: 'Bank', width: 26, value: (l) => ({ text: l.bankName }) },
  { header: 'Branch', width: 22, value: (l) => ({ text: l.bankBranch }) },
  {
    header: 'Account number',
    width: 22,
    value: (l) => ({ text: l.accountNumber }),
  },
  { header: 'Amount', width: 16, value: (l) => ({ cents: l.cents }) },
  { header: 'Reference', width: 20, value: (l) => ({ text: l.reference }) },
];

const CSV = { separator: ',', newline: '\r\n' } as const;

export const BANK_FILE_FORMATS = ['xlsx', 'csv'] as const;
export type BankFileFormat = (typeof BANK_FILE_FORMATS)[number];

export const CONTENT_TYPES: Record<BankFileFormat, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv; charset=utf-8',
};

/**
 * Text a spreadsheet program could run as a formula (`=…`, `+…`, `-…`, `@…`, or one hidden behind
 * a tab or line break) gets a leading apostrophe, which makes it plain text.
 */
export function safeText(s: string): string {
  return /^[=+\-@\t\r\n]/.test(s) ? `'${s}` : s;
}

const csvCell = (s: string): string =>
  /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;

export function buildCsv(lines: FileLine[]): Buffer {
  const rows = [
    COLUMNS.map((c) => c.header),
    ...lines.map((l) =>
      COLUMNS.map((c) => {
        const v = c.value(l);
        return 'cents' in v ? centsToAmount(v.cents) : safeText(v.text);
      }),
    ),
  ];
  return Buffer.from(
    rows.map((r) => r.map(csvCell).join(CSV.separator) + CSV.newline).join(''),
    'utf8',
  );
}

const header = (text: string): XlsxCell => ({ kind: 'header', text });

/** Sheet 1: the payments. Sheet 2: who was left out and why (name, amount, reason only). */
export function buildWorkbook(
  lines: FileLine[],
  leftOut: FileLeftOut[],
): Buffer {
  return buildXlsx([
    {
      name: 'Payments',
      widths: COLUMNS.map((c) => c.width),
      rows: [
        COLUMNS.map((c) => header(c.header)),
        ...lines.map((l) =>
          COLUMNS.map((c): XlsxCell => {
            const v = c.value(l);
            return 'cents' in v
              ? { kind: 'amount', cents: v.cents }
              : { kind: 'text', text: v.text };
          }),
        ),
      ],
    },
    {
      name: 'Left out',
      widths: [32, 16, 60],
      rows: [
        ['Name', 'Amount', 'Reason'].map(header),
        ...leftOut.map((x): XlsxCell[] => [
          { kind: 'text', text: x.name },
          x.cents === null
            ? { kind: 'text', text: 'Not final' }
            : { kind: 'amount', cents: x.cents },
          { kind: 'text', text: x.reason },
        ]),
      ],
    },
  ]);
}

export function buildFile(
  format: BankFileFormat,
  lines: FileLine[],
  leftOut: FileLeftOut[],
): Buffer {
  return format === 'csv' ? buildCsv(lines) : buildWorkbook(lines, leftOut);
}
