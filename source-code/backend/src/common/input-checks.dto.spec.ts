import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { CreateExceptionDto } from '../collections/dto/create-exception.dto';
import { UpdateCollectionDto } from '../collections/dto/update-collection.dto';
import { MarkAttendanceDto } from '../employees/dto/mark-attendance.dto';
import { PayAdjustmentDto } from '../employees/dto/pay-adjustment.dto';
import { RequestAdvanceDto } from '../employees/dto/request-advance.dto';
import { IssueAdvanceDto } from '../estates/dto/issue-advance.dto';
import { CreateBatchDto } from '../fertilizer/dto/create-batch.dto';
import { RecordMovementDto } from '../fertilizer/dto/record-movement.dto';
import { DeclareHolidayDto, HolidayDto } from '../holidays/dto/holiday.dto';
import {
  CreateExpenseDto,
  UpdateExpenseDto,
} from '../reports/dto/create-expense.dto';

/** Each changed DTO, with a good value and each wrong one (bug hunt #288, PR B). */
const messages = <T extends object>(cls: new () => T, o: object): string[] =>
  validateSync(plainToInstance(cls, o) as object).flatMap((e) => [
    ...Object.values(e.constraints ?? {}),
    ...(e.children ?? []).flatMap((c) =>
      (c.children ?? []).flatMap((cc) => Object.values(cc.constraints ?? {})),
    ),
  ]);

function check<T extends object>(
  cls: new () => T,
  good: object,
  wrong: [object, string][],
) {
  it(`${cls.name}: the good value passes`, () => {
    expect(messages(cls, good)).toEqual([]);
  });
  it.each(wrong)(`${cls.name}: %j is refused`, (patch, message) => {
    expect(messages(cls, { ...good, ...patch }).join(' | ')).toContain(message);
  });
}

const PAST = '2026-05-10';

describe('input checks on the DTOs', () => {
  check(
    CreateExceptionDto,
    { estateId: 1, reportedWeight: 12.5, date: PAST, reason: 'Scale broke' },
    [
      [{ date: '2026-02-31' }, 'Date must be a real date'],
      [{ date: '9999-12-31' }, "Date can't be in the future"],
      [{ date: '1900-01-01' }, "Date can't be before 1 Jan 2000"],
      [{ reportedWeight: 100_000_000 }, 'Weight can be at most 10,000 kg'],
      [{ reason: '   ' }, "Reason can't be empty or only spaces"],
    ],
  );

  check(UpdateCollectionDto, { weightKg: 20, date: '1999-05-01' }, [
    [{ date: '2026-02-31' }, 'Date must be a real date'],
    [{ weightKg: 1e9 }, 'Weight can be at most 10,000 kg'],
  ]);

  check(
    CreateBatchDto,
    {
      item: 'Urea',
      category: 'Fertilizer',
      quantityKg: 500,
      unit: 'kg',
      receivedDate: PAST,
      expiryDate: '2028-01-01',
    },
    [
      [{ receivedDate: '2026-02-31' }, 'Received date must be a real date'],
      [{ receivedDate: '2999-01-01' }, "Received date can't be in the future"],
      [{ expiryDate: '2027-02-29' }, 'Expiry date must be a real date'],
      [{ quantityKg: 1e9 }, 'Quantity can be at most 1,000,000 kg'],
      [{ location: 'x'.repeat(101) }, 'Storage location can be at most 100'],
      [{ supplier: 'x'.repeat(101) }, 'Supplier can be at most 100'],
      [{ lotNumber: 'x'.repeat(51) }, 'Lot number can be at most 50'],
      [{ item: ' ' }, "Item can't be empty or only spaces"],
    ],
  );

  check(
    RecordMovementDto,
    { type: 'Incoming', batchId: 'FB-0001', quantityKg: 10, date: PAST },
    [
      [{ date: '2026-04-31' }, 'Date must be a real date'],
      [{ date: '2999-01-01' }, "Date can't be in the future"],
      [{ quantityKg: 1e9 }, 'Quantity can be at most 1,000,000 kg'],
      [{ unitCost: 1e12 }, 'Unit cost can be at most Rs 100,000'],
      [{ ratePerKg: 1e7 }, 'Rate can be at most Rs 100,000'],
      [{ destination: 'x'.repeat(101) }, 'Destination can be at most 100'],
    ],
  );

  check(
    CreateExpenseDto,
    {
      categoryId: 1,
      amount: 1500.5,
      date: PAST,
      description: 'Diesel',
      paidVia: 'cash',
    },
    [
      [{ date: '2026-02-31' }, 'Date must be a real date'],
      [{ date: '1900-01-01' }, "Date can't be before 1 Jan 2000"],
      [{ amount: 1e10 }, 'Amount can be at most Rs 100,000,000'],
      [{ amount: 0.5 }, 'Amount must be at least Rs 1'],
      [{ description: '  ' }, "Description can't be empty or only spaces"],
    ],
  );

  // an edit: an old date still passes here (the service checks a CHANGED date)
  check(UpdateExpenseDto, { date: '1999-12-01' }, [
    [{ date: '2026-02-31' }, 'Date must be a real date'],
    [{ description: ' ' }, "Description can't be empty or only spaces"],
  ]);

  check(
    MarkAttendanceDto,
    { date: PAST, records: [{ employeeId: 'EMP-0001', status: 'Present' }] },
    [
      [{ date: '2026-02-31' }, 'Date must be a real date'],
      [{ date: '1900-01-01' }, "Date can't be before 1 Jan 2000"],
    ],
  );

  // holidays are planned ahead: a future day is fine, an impossible one isn't
  check(HolidayDto, { date: '2030-04-14', name: 'New Year', type: 'public' }, [
    [{ date: '2030-02-30' }, 'Date must be a real date'],
  ]);
  check(
    DeclareHolidayDto,
    {
      from: '2030-01-01',
      to: '2030-01-02',
      name: 'Flood',
      reason: 'Roads closed',
      paid: true,
      appliesTo: 'all',
      collectionStops: true,
    },
    [[{ to: '2030-01-32' }, 'To must be a real date']],
  );

  check(
    RequestAdvanceDto,
    { employeeId: 'EMP-0001', amount: 5000, reason: 'Medical' },
    [
      [{ amount: 0.001 }, 'Amount can have at most 2 decimals'],
      [{ amount: 1e9 }, 'Amount can be at most Rs 10,000,000'],
      [{ installmentAmount: 0.5 }, 'Installment must be at least Rs 1'],
      [{ reason: '   ' }, "Reason can't be empty or only spaces"],
    ],
  );

  check(
    IssueAdvanceDto,
    { estateId: 'EST-0001', amount: 5000, reason: 'Seed' },
    [
      [{ amount: 0.001 }, 'Amount can have at most 2 decimals'],
      [{ amount: 0.5 }, 'Amount must be at least Rs 1'],
      [{ amount: 2e7 }, 'Amount can be at most Rs 10,000,000'],
      [{ reason: '  ' }, "Reason can't be empty or only spaces"],
    ],
  );

  check(
    PayAdjustmentDto,
    {
      scope: 'all',
      direction: 'increase',
      kind: 'percent',
      amount: 100,
      rounding: 0,
      effectiveDate: '2027-03-01',
    },
    [
      [{ amount: 5000 }, 'A pay change can be at most 100% in one change'],
      [{ amount: 1234567890123 }, 'A pay change can be at most 100%'],
    ],
  );

  it('PayAdjustmentDto: a Rs change over 100 is left to the per-rate preview check', () => {
    expect(
      messages(PayAdjustmentDto, {
        scope: 'all',
        direction: 'increase',
        kind: 'amount',
        amount: 150,
        rounding: 0,
        effectiveDate: '2027-03-01',
      }),
    ).toEqual([]);
  });
});
