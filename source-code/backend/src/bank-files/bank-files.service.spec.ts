import { Logger } from '@nestjs/common';
import { QueryFailedError, type DataSource } from 'typeorm';
import type { AuditService } from '../audit/audit.service';
import { FakeRepo } from '../collections/testing/fake-repo';
import { EmployeeEntity } from '../employees/employee.entity';
import { PayrollRunEntity } from '../employees/payroll-run.entity';
import { EstateEntity } from '../estates/estate.entity';
import { SettlementEntity } from '../estates/settlement.entity';
import { inboxWorld } from '../inbox/testing/inbox-fakes';
import { atTheSameMoment, attachSerialTx } from '../testing/tx-fakes';
import type { UsersService } from '../users/users.service';
import type { PaymentCandidate } from './bank-file-rules';
import { BankFileSettingsEntity } from './bank-file-settings.entity';
import { BankFilesService, type BankFileCaller } from './bank-files.service';
import { BankPaymentFileLineEntity } from './bank-payment-file-line.entity';
import { BankPaymentFileEntity } from './bank-payment-file.entity';
import { BankPaymentChoiceEntity } from './bank-payment-choice.entity';
import type { BankPaymentsReader } from './bank-payments.reader';

/**
 * The service's rules with in-memory tables, so CI runs them. The locks, indexes and CHECKs are
 * proven against a real database in test/bank-files.e2e-spec.ts.
 */

/** `insert`, for the lines and settings; settings are keyed by factory. */
class Rows<T extends object> extends FakeRepo<T> {
  insert(items: T | T[]): Promise<void> {
    for (const x of Array.isArray(items) ? items : [items]) void this.save(x);
    return Promise.resolve();
  }
}

const ACCOUNT = '0001234567';
const MONTH = '2026-11';
const admin: BankFileCaller = { sub: '1', role: 'Administrator', factoryId: 1 };
const manager: BankFileCaller = { sub: '3', role: 'Manager', factoryId: 1 };
const otherFactory: BankFileCaller = {
  sub: '9',
  role: 'Administrator',
  factoryId: 2,
};

function world(
  opts: { startMonth?: string | null; auditFails?: boolean } = {},
) {
  const files = new Rows<BankPaymentFileEntity>();
  const lines = new Rows<BankPaymentFileLineEntity>();
  const choices = new Rows<BankPaymentChoiceEntity>();
  const settings = new Rows<BankFileSettingsEntity>(null);
  const settlements = new Rows<SettlementEntity>();
  const inbox = inboxWorld({
    people: [
      { id: 1, role: 'factory_admin', factoryId: 1 },
      { id: 3, role: 'factory_manager', factoryId: 1 },
      { id: 9, role: 'factory_admin', factoryId: 2 },
    ],
    grants: [
      { role: 'Administrator', module: 'bankFilesCancel', level: 'view' },
      { role: 'Manager', module: 'bankFilesCancel', level: 'approve' },
    ],
  });
  const tx = attachSerialTx([
    ...inbox.entries,
    [BankPaymentFileEntity, files],
    [BankPaymentFileLineEntity, lines],
    [BankPaymentChoiceEntity, choices],
    [BankFileSettingsEntity, settings],
    [SettlementEntity, settlements],
    [PayrollRunEntity, new Rows<PayrollRunEntity>()],
    [EstateEntity, new Rows<EstateEntity>()],
    [EmployeeEntity, new Rows<EmployeeEntity>()],
  ]);
  if (opts.startMonth !== null) {
    settings.seed({
      factoryId: 1,
      startMonth: opts.startMonth ?? MONTH,
    } as BankFileSettingsEntity);
  }

  const payments = new Map<string, PaymentCandidate>();
  const add = (
    id: string,
    cents: number,
    over: Partial<PaymentCandidate> = {},
  ) => {
    settlements.seed({
      id,
      estateId: 1,
      factoryId: 1,
      period: 'November 2026',
    } as SettlementEntity);
    payments.set(id, {
      sourceId: id,
      personId: 1,
      payeeName: `Owner ${id}`,
      description: 'Estate',
      cents,
      state: 'final',
      amountKnown: true,
      method: 'bank',
      processedMethod: 'bank',
      bankName: 'Example Bank',
      bankBranch: 'Example Branch',
      accountNumber: ACCOUNT,
      inFile: null,
      added: null,
      leftOut: null,
      ...over,
    });
  };
  const reader = {
    read: jest.fn((_m: unknown, factoryId: number) =>
      Promise.resolve(
        [...(factoryId === 1 ? payments.values() : [])].map((p) => {
          const line = lines.rows.find(
            (l) =>
              l.settlementId === p.sourceId &&
              files.rows.find((f) => f.id === l.fileId)!.status !== 'cancelled',
          );
          const c = choices.rows.find(
            (x) => x.settlementId === p.sourceId && !x.undoneAt,
          );
          const made = c && { id: c.id, by: c.madeBy, at: new Date() };
          return {
            ...p,
            inFile: line?.fileId ?? null,
            added: c?.choice === 'added' ? { ...made!, note: c.note! } : null,
            leftOut:
              c?.choice === 'left_out'
                ? { ...made!, reason: c.reason!, note: c.note }
                : null,
          };
        }),
      ),
    ),
  };
  const audited: unknown[] = [];
  const audit = {
    recordOrThrow: jest.fn((actor: unknown, input: unknown) => {
      if (opts.auditFails) return Promise.reject(new Error('audit is down'));
      audited.push({ actor, input });
      return Promise.resolve();
    }),
  };
  const service = new BankFilesService(
    {
      manager: tx,
      transaction: (work: Parameters<typeof tx.transaction>[0]) =>
        tx.transaction(work),
      getRepository: (entity: never) => tx.getRepository(entity),
    } as unknown as DataSource,
    reader as unknown as BankPaymentsReader,
    audit as unknown as AuditService,
    {
      getProfile: (id: number) => Promise.resolve({ name: `User ${id}` }),
    } as unknown as UsersService,
  );
  const create = (expectedCount: number, expectedTotal: number) =>
    service.create(admin, {
      type: 'owners',
      month: MONTH,
      expectedCount,
      expectedTotal,
    });
  return {
    ...{ service, add, create, audited, reader },
    ...{ files, lines, choices, settings, inbox, tx },
  };
}

describe('BankFilesService', () => {
  let error: jest.SpyInstance;
  beforeEach(() => {
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });
  afterEach(() => error.mockRestore());

  it('makes nothing until the start month is set, or before it', async () => {
    for (const startMonth of [null, '2026-12']) {
      const w = world({ startMonth });
      w.add('S1', 10000);
      await expect(w.create(1, 100)).rejects.toMatchObject({ status: 409 });
      expect(w.files.rows).toHaveLength(0);
      expect(await w.service.preview(admin, 'owners', MONTH)).toMatchObject({
        blocked: expect.any(String) as string,
        payments: [],
      });
    }
  });

  it('copies the payee into the file and never into the audit entry', async () => {
    const w = world();
    w.add('S1', 10050);
    w.add('S2', 1);
    expect(await w.create(2, 100.51)).toMatchObject({
      count: 2,
      total: 100.51,
    });
    expect(
      w.lines.rows.map((l) => [l.position, l.accountNumber, l.amount]),
    ).toEqual([
      [1, ACCOUNT, '100.50'],
      [2, ACCOUNT, '0.01'],
    ]);
    expect(JSON.stringify(w.audited)).not.toMatch(/0001234567|Owner S1/);
  });

  it('two people at the same moment: one file', async () => {
    const w = world();
    w.add('S1', 10000);
    const { won, refused } = await atTheSameMoment(
      () => w.create(1, 100),
      () => w.create(1, 100),
    );
    expect(won).toHaveLength(1);
    expect(refused).toEqual([expect.objectContaining({ status: 409 })]);
    expect(w.lines.rows).toHaveLength(1);
  });

  it('refuses when the count or total on the screen is out of date', async () => {
    const w = world();
    w.add('S1', 10000);
    await expect(w.create(2, 100)).rejects.toMatchObject({ status: 409 });
    await expect(w.create(1, 99.99)).rejects.toMatchObject({ status: 409 });
    expect(w.files.rows).toHaveLength(0);
  });

  it('keeps nothing when the audit entry fails', async () => {
    const w = world({ auditFails: true });
    w.add('S1', 10000);
    await expect(w.create(1, 100)).rejects.toMatchObject({ status: 500 });
    expect(w.files.rows).toHaveLength(0);
    expect(w.lines.rows).toHaveLength(0);
  });

  it('logs only the code and constraint of a database error, never its values', async () => {
    const w = world();
    w.add('S1', 10000);
    jest.spyOn(w.lines, 'insert').mockRejectedValue(
      new QueryFailedError(
        'INSERT …',
        [ACCOUNT],
        Object.assign(new Error('violates check'), {
          code: '23514',
          constraint: 'some_check',
          detail: `Failing row contains (${ACCOUNT})`,
        }),
      ),
    );
    await expect(w.create(1, 100)).rejects.toMatchObject({ status: 500 });
    expect(error.mock.calls).toEqual([
      ['Bank file create failed: database error 23514 some_check'],
    ]);
  });

  describe('cancelling takes two people', () => {
    const made = async () => {
      const w = world();
      w.add('S1', 10000);
      const { id } = await w.create(1, 100);
      return { w, id };
    };

    it('the person who asked can’t decide; someone else can', async () => {
      const { w, id } = await made();
      await w.service.requestCancel(admin, id, 'Wrong month');
      await expect(w.service.decideCancel(admin, id)).rejects.toMatchObject({
        status: 403,
      });
      await expect(
        w.service.decideCancel(admin, id, 'no'),
      ).rejects.toMatchObject({ status: 403 });
      expect(await w.service.decideCancel(manager, id)).toMatchObject({
        status: 'cancelled',
      });
      // only now can the payment go into a new file
      expect(await w.create(1, 100)).toMatchObject({ count: 1 });
      expect(w.inbox.notifications.rows.map((n) => [n.userId, n.type])).toEqual(
        [
          [3, 'bank_file_cancel_requested'],
          [1, 'bank_file_cancel_decided'],
        ],
      );
    });

    it('while it waits the payment stays locked in and nothing is downloaded', async () => {
      const { w, id } = await made();
      await w.service.requestCancel(admin, id, 'Wrong month');
      await expect(w.create(1, 100)).rejects.toMatchObject({ status: 409 });
      await expect(w.service.download(admin, id, 'csv')).rejects.toMatchObject({
        status: 409,
      });
      await w.service.decideCancel(manager, id, 'It is right');
      const file = await w.service.download(admin, id, 'csv');
      expect(file.content.toString()).toContain(`,${ACCOUNT},100.00,S1`);
    });

    it('says how many people could confirm, not counting the one who asked', async () => {
      const { w, id } = await made();
      await w.service.requestCancel(admin, id, 'Wrong month');
      expect(await w.service.detail(admin, id)).toMatchObject({
        confirmers: 1,
      });
      w.inbox.users.rows.find((u) => u.id === 3)!.status = 'suspended';
      expect(await w.service.detail(admin, id)).toMatchObject({
        confirmers: 0,
      });
    });

    it('refuses a reason that repeats an account number', async () => {
      const { w, id } = await made();
      await expect(
        w.service.requestCancel(admin, id, 'sent to 000 1234 567'),
      ).rejects.toMatchObject({ status: 400 });
    });
  });

  it('leaves a payment out of every later file until it is put back', async () => {
    const w = world();
    w.add('S1', 10000);
    w.add('S2', 5000);
    const leave = (over: object = {}) =>
      w.service.leaveOut(admin, {
        type: 'owners',
        id: 'S2',
        reason: 'paid_another_way',
        ...over,
      });
    await expect(leave({ reason: 'other' })).rejects.toMatchObject({
      status: 400,
    });
    await expect(leave({ note: `to ${ACCOUNT}` })).rejects.toMatchObject({
      status: 400,
    });
    await leave();
    expect(await w.create(1, 100)).toMatchObject({ count: 1 });
    expect(await w.service.preview(admin, 'owners', MONTH)).toMatchObject({
      count: 0,
    });
    await w.service.putBack(admin, w.choices.rows[0].id);
    expect(await w.create(1, 50)).toMatchObject({ count: 1, total: 50 });
    // now it is in a file
    await expect(leave()).rejects.toMatchObject({ status: 409 });
  });

  describe('a payment whose method was not recorded', () => {
    const old = { processedMethod: null } as const;
    const addS1 = (w: ReturnType<typeof world>, reason = 'Checked: unpaid') =>
      w.service.addByHand(admin, { type: 'owners', id: 'S1', reason });

    it('stays out until someone adds it with a reason, and that can be undone', async () => {
      const w = world();
      w.add('S1', 10000, old);
      expect(await w.service.preview(admin, 'owners', MONTH)).toMatchObject({
        count: 0,
        leftOut: [
          {
            code: 'not_recorded',
            reason: 'Payment method was not recorded',
            addByHand: { allowed: true, why: null },
          },
        ],
      });
      await expect(addS1(w, `into ${ACCOUNT}`)).rejects.toMatchObject({
        status: 400,
      });
      await addS1(w);
      await expect(addS1(w)).rejects.toMatchObject({ status: 409 });
      expect(await w.service.preview(admin, 'owners', MONTH)).toMatchObject({
        count: 1,
        payments: [{ added: { by: 'User 1', reason: 'Checked: unpaid' } }],
      });
      const { id } = w.choices.rows[0];
      // it is an add, not a leave-out
      await expect(w.service.putBack(admin, id)).rejects.toMatchObject({
        status: 404,
      });
      await expect(w.service.undoAdd(otherFactory, id)).rejects.toMatchObject({
        status: 404,
      });
      await w.service.undoAdd(admin, id);
      await expect(w.service.undoAdd(admin, id)).rejects.toMatchObject({
        status: 409,
      });
      expect(await w.service.preview(admin, 'owners', MONTH)).toMatchObject({
        count: 0,
      });
      expect(w.audited).toMatchObject([
        {
          input: {
            action: 'Added a payment to bank files by hand',
            record: 'S1',
            reason: 'Checked: unpaid',
          },
        },
        { input: { action: 'Took back a payment added by hand' } },
      ]);
    });

    it('can’t be undone while it is in a file', async () => {
      const w = world();
      w.add('S1', 10000, old);
      await addS1(w);
      await w.create(1, 100);
      await expect(
        w.service.undoAdd(admin, w.choices.rows[0].id),
      ).rejects.toMatchObject({ status: 409 });
    });

    it('never adds one recorded as cash, or paid in cash now', async () => {
      for (const over of [
        { processedMethod: 'cash' },
        { processedMethod: null, method: 'cash' },
      ] as const) {
        const w = world();
        w.add('S1', 10000, over);
        await expect(addS1(w)).rejects.toMatchObject({ status: 409 });
        expect(w.choices.rows).toHaveLength(0);
      }
    });

    it('is left out or added, never both', async () => {
      const w = world();
      w.add('S1', 10000, old);
      const leave = () =>
        w.service.leaveOut(admin, {
          type: 'owners',
          id: 'S1',
          reason: 'on_hold',
        });
      await leave();
      await expect(addS1(w)).rejects.toMatchObject({ status: 409 });
      await w.service.putBack(admin, w.choices.rows[0].id);
      await addS1(w);
      await expect(leave()).rejects.toMatchObject({ status: 409 });
    });

    it('two people adding it at once: one of them', async () => {
      const w = world();
      w.add('S1', 10000, old);
      const { won, refused } = await atTheSameMoment(
        () => addS1(w),
        () => addS1(w),
      );
      expect(won).toHaveLength(1);
      expect(refused).toEqual([expect.objectContaining({ status: 409 })]);
      expect(w.choices.rows).toHaveLength(1);
    });

    it('is not added when the audit entry fails', async () => {
      const w = world({ auditFails: true });
      w.add('S1', 10000, old);
      await expect(addS1(w)).rejects.toMatchObject({ status: 500 });
      expect(w.choices.rows).toHaveLength(0);
    });
  });

  it('needs a reason to move the start month earlier, not later', async () => {
    const w = world();
    await expect(
      w.service.setStartMonth(admin, '2026-10'),
    ).rejects.toMatchObject({ status: 400 });
    await w.service.setStartMonth(admin, '2026-12');
    await w.service.setStartMonth(admin, '2026-10', 'October is unpaid');
    expect(w.settings.rows).toHaveLength(1);
    expect(w.settings.rows[0].startMonth).toBe('2026-10');
    expect(w.audited).toHaveLength(2);
  });

  it('answers 404 for another factory’s file', async () => {
    const w = world();
    w.add('S1', 10000);
    const { id } = await w.create(1, 100);
    const no = { status: 404 };
    await expect(w.service.detail(otherFactory, id)).rejects.toMatchObject(no);
    await expect(
      w.service.download(otherFactory, id, 'csv'),
    ).rejects.toMatchObject(no);
    await expect(
      w.service.requestCancel(otherFactory, id, 'x'),
    ).rejects.toMatchObject(no);
    expect(await w.service.list(otherFactory)).toEqual([]);
  });
});
