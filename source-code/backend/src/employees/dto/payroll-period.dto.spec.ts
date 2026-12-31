import 'reflect-metadata';
import { type ClassConstructor, plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PERIOD_LABEL_MESSAGE } from '../../reports/reports-map';
import { GeneratePayrollDto } from './generate-payroll.dto';
import { ProcessPayrollDto } from './process-payroll.dto';

/** The period messages class-validator gives for a body (empty when it passes). */
async function periodErrors(
  cls: ClassConstructor<object>,
  body: object,
): Promise<string[]> {
  const errors = await validate(plainToInstance(cls, body), {
    whitelist: true,
  });
  return errors
    .filter((e) => e.property === 'period')
    .flatMap((e) => Object.values(e.constraints ?? {}));
}

const WRONG = [
  '2026-11',
  '11/2026',
  'Nov 2026',
  'november 2026',
  'NOVEMBER 2026',
  'November  2026',
  ' November 2026',
  'November 2026 ',
  'November 26',
  'November 1999',
  'Novembre 2026',
  'November',
  '',
];

describe('payroll period format (Generate and Process)', () => {
  it.each(['January 2026', 'November 2026', 'December 2099', 'July 2000'])(
    'accepts %p',
    async (period) => {
      expect(await periodErrors(GeneratePayrollDto, { period })).toEqual([]);
      expect(await periodErrors(ProcessPayrollDto, { period })).toEqual([]);
    },
  );

  it.each(WRONG)(
    'Generate refuses %p with the clear message',
    async (period) => {
      expect(await periodErrors(GeneratePayrollDto, { period })).toContain(
        PERIOD_LABEL_MESSAGE,
      );
    },
  );

  it.each(WRONG)(
    'Process refuses %p with the clear message',
    async (period) => {
      expect(await periodErrors(ProcessPayrollDto, { period })).toContain(
        PERIOD_LABEL_MESSAGE,
      );
    },
  );

  it('Generate needs a period; Process may leave it out (every Pending row)', async () => {
    expect(await periodErrors(GeneratePayrollDto, {})).toContain(
      PERIOD_LABEL_MESSAGE,
    );
    expect(await periodErrors(ProcessPayrollDto, {})).toEqual([]);
  });

  it('refuses a period that is not text', async () => {
    expect(
      await periodErrors(GeneratePayrollDto, { period: 202611 }),
    ).not.toEqual([]);
    expect(
      await periodErrors(ProcessPayrollDto, { period: ['November 2026'] }),
    ).not.toEqual([]);
  });
});
