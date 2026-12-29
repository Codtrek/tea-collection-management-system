import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { Repository } from 'typeorm';
import type { AuditService } from '../audit/audit.service';
import { inboxWorld } from '../inbox/testing/inbox-fakes';
import { attachSerialTx, atTheSameMoment } from '../testing/tx-fakes';
import { EstateAdvancePlanService } from './estate-advance-plan.service';
import { EstateAdvanceRecoveryEntity } from './estate-advance-recovery.entity';
import { EstateAdvanceRescheduleEntity } from './estate-advance-reschedule.entity';
import {
  DEFAULT_ESTATE_ADVANCE_SETTINGS,
  type EstateAdvanceSettingsService,
} from './estate-advance-settings.service';
import { EstateAdvanceEntity } from './estate-advance.entity';
import { EstateEntity } from './estate.entity';
import type { Actor, EstatesService } from './estates.service';

/** In-memory repo — SERIAL ids like the DB; like a table, reads hand out copies and only `save`
 *  changes what is stored. */
function fake<T extends { id: string | number }>(seed: T[] = []) {
  const rows = new Map<string | number, T>(seed.map((r) => [r.id, r]));
  return {
    rows,
    find: ({ where }: { where?: Partial<T> } = {}) =>
      Promise.resolve(
        [...rows.values()]
          .filter(
            (r) =>
              !where ||
              Object.entries(where).every(
                ([k, v]) => (r as Record<string, unknown>)[k] === v,
              ),
          )
          .map((r) => ({ ...r })),
      ),
    findOne: ({ where }: { where: Partial<T> }) =>
      Promise.resolve(
        ((r) => (r ? { ...r } : null))(
          [...rows.values()].find((r) =>
            Object.entries(where).every(
              ([k, v]) => (r as Record<string, unknown>)[k] === v,
            ),
          ),
        ),
      ),
    create: (p: Partial<T>) =>
      ({ createdAt: new Date(), ...p }) as unknown as T,
    save: (r: T) => {
      if (r.id === undefined) (r as { id: number }).id = rows.size + 1;
      rows.set(r.id, { ...r });
      return Promise.resolve(r);
    },
  };
}

const officer: Actor = {
  name: 'S. Fernando',
  role: 'Officer',
  sub: 11,
  factoryId: 1,
};
const other: Actor = {
  name: 'A. Bandara',
  role: 'Officer',
  sub: 12,
  factoryId: 1,
};
/** the same permissions, in another factory */
const officerB: Actor = { ...officer, sub: 21, factoryId: 2 };
const otherB: Actor = { ...other, sub: 22, factoryId: 2 };

function setup() {
  const advances = fake<EstateAdvanceEntity>([
    {
      id: 'EADV-1',
      factoryId: 1,
      estateId: 1,
      estateName: 'Green Valley Estate',
      amount: '50000',
      reason: 'r',
      dateIssued: '2026-11-05',
      issuedBy: officer.name,
      status: 'recovering',
      installmentAmount: '10000',
      installmentMonths: 5,
      startPeriod: 'December 2026',
      createdAt: new Date(),
    },
  ]);
  const recoveries = fake<EstateAdvanceRecoveryEntity>([
    {
      id: 1,
      advanceId: 'EADV-1',
      settlementId: 'SET-12',
      kind: 'settlement',
      period: 'December 2026',
      plannedAmount: '10000',
      amount: '10000',
      status: 'recovered',
      reference: null,
      paidOn: null,
      recordedBy: 'x',
      recoveredAt: new Date(),
      createdAt: new Date(),
    },
  ]);
  const reschedules = fake<EstateAdvanceRescheduleEntity>();
  // money decisions write their audit row fail-closed (recordOrThrow), inside the transaction
  const record = jest.fn().mockResolvedValue(undefined);
  const audit = { record, recordOrThrow: record };
  const estates = fake<EstateEntity>([{ id: 1 } as EstateEntity]);
  const world = inboxWorld({
    people: [
      { id: 11, role: 'factory_officer', factoryId: 1 },
      { id: 12, role: 'factory_officer', factoryId: 1 },
    ],
  });
  attachSerialTx([
    [EstateEntity, estates],
    [EstateAdvanceEntity, advances],
    [EstateAdvanceRecoveryEntity, recoveries],
    [EstateAdvanceRescheduleEntity, reschedules],
    ...world.entries,
  ]);
  const service = new EstateAdvancePlanService(
    advances as unknown as Repository<EstateAdvanceEntity>,
    recoveries as unknown as Repository<EstateAdvanceRecoveryEntity>,
    reschedules as unknown as Repository<EstateAdvanceRescheduleEntity>,
    { assertCanWrite: () => undefined } as unknown as EstatesService,
    {
      get: () => Promise.resolve(DEFAULT_ESTATE_ADVANCE_SETTINGS),
    } as unknown as EstateAdvanceSettingsService,
    audit as unknown as AuditService,
  );
  return { service, advances, recoveries, reschedules, audit, world };
}

describe('EstateAdvancePlanService — reschedule', () => {
  it('can’t start in a processed period', async () => {
    const { service } = setup();
    await expect(
      service.requestReschedule(
        'EADV-1',
        { installmentAmount: 8000, startMonth: '2026-12', note: 'x' },
        officer,
      ),
    ).rejects.toThrow(
      'December 2026 is already processed — start the new plan after it.',
    );
  });

  it('the requester can’t approve their own; someone else can, and the plan changes', async () => {
    const { service, advances, audit, world } = setup();
    const r = await service.requestReschedule(
      'EADV-1',
      { installmentAmount: 8000, startMonth: '2027-02', note: 'Poor season' },
      officer,
    );
    await expect(
      service.decideReschedule(
        'EADV-1',
        r.id,
        { decision: 'approve' },
        officer,
      ),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      service.decideReschedule('EADV-1', r.id, { decision: 'reject' }, other),
    ).rejects.toThrow('A reason is required to reject a reschedule.');
    const decided = await service.decideReschedule(
      'EADV-1',
      r.id,
      { decision: 'approve' },
      other,
    );
    expect(decided.status).toBe('Approved');
    const a = advances.rows.get('EADV-1')!;
    // Rs 40,000 left at Rs 8,000 → 5 periods from February 2027
    expect([a.installmentAmount, a.installmentMonths, a.startPeriod]).toEqual([
      '8000',
      5,
      'February 2027',
    ]);
    expect(audit.record).toHaveBeenCalledTimes(2);
    // the officer who asked hears the decision in their inbox; the decider doesn't
    expect(world.notifications.rows).toEqual([
      expect.objectContaining({
        userId: 11,
        factoryId: 1,
        type: 'estate_advance_reschedule_decided',
        title: 'Estate advance reschedule approved — Green Valley Estate',
        referenceType: 'estate_advance',
        referenceKey: 'EADV-1',
      }),
    ]);
  });
});

describe('EstateAdvancePlanService — early repayment', () => {
  it('records a bank repayment, shortens the balance, Deducted only at Rs. 0', async () => {
    const { service, advances } = setup();
    await expect(
      service.recordRepayment(
        'EADV-1',
        {
          kind: 'bank',
          amount: 50000,
          paidOn: '2027-01-10',
          reference: 'BOC-1',
        },
        other,
      ),
    ).rejects.toThrow(BadRequestException);
    const part = await service.recordRepayment(
      'EADV-1',
      { kind: 'bank', amount: 15000, paidOn: '2027-01-10', reference: 'BOC-1' },
      other,
    );
    expect(part.remaining).toBe(25000);
    expect(advances.rows.get('EADV-1')!.status).toBe('recovering');
    const done = await service.recordRepayment(
      'EADV-1',
      {
        kind: 'cash',
        amount: 25000,
        paidOn: '2027-01-12',
        reference: 'RCPT-9',
      },
      other,
    );
    expect(done.remaining).toBe(0);
    expect(advances.rows.get('EADV-1')!.status).toBe('deducted');
  });
});

describe('EstateAdvancePlanService — at the same moment, and a failed audit write', () => {
  const third: Actor = {
    name: 'M. Jayasuriya',
    role: 'Administrator',
    sub: 13,
    factoryId: 1,
  };
  const ask = (service: EstateAdvancePlanService) =>
    service.requestReschedule(
      'EADV-1',
      { installmentAmount: 8000, startMonth: '2027-02', note: 'Poor season' },
      officer,
    );

  it('reschedule approve and reject at the same moment: one wins, the other gets 409, one inbox item', async () => {
    const { service, advances, reschedules, audit, world } = setup();
    const r = await ask(service);
    audit.record.mockClear();
    const { won, refused } = await atTheSameMoment(
      () =>
        service.decideReschedule(
          'EADV-1',
          r.id,
          { decision: 'approve' },
          other,
        ),
      () =>
        service.decideReschedule(
          'EADV-1',
          r.id,
          { decision: 'reject', reason: 'Too long' },
          third,
        ),
    );
    expect(won).toHaveLength(1);
    expect(refused).toEqual([expect.objectContaining({ status: 409 })]);
    expect(world.notifications.rows).toHaveLength(1);
    expect(audit.record).toHaveBeenCalledTimes(1);
    const approved = reschedules.rows.get(r.id)!.status === 'Approved';
    expect(advances.rows.get('EADV-1')!.installmentAmount).toBe(
      approved ? '8000' : '10000',
    );
  });

  it('a failed audit write cancels the reschedule decision: still Pending, old plan, no inbox item', async () => {
    const { service, advances, reschedules, audit, world } = setup();
    const r = await ask(service);
    audit.record.mockRejectedValueOnce(new Error('audit table unavailable'));
    await expect(
      service.decideReschedule('EADV-1', r.id, { decision: 'approve' }, other),
    ).rejects.toThrow('audit table unavailable');
    expect(reschedules.rows.get(r.id)!.status).toBe('Pending');
    expect(advances.rows.get('EADV-1')!).toMatchObject({
      installmentAmount: '10000',
      startPeriod: 'December 2026',
    });
    expect(world.notifications.rows).toEqual([]);
  });

  it('two repayments at the same moment can’t together repay more than is owed', async () => {
    const { service, recoveries } = setup();
    // Rs. 40,000 is left; each alone fits, both together don't
    const { won, refused } = await atTheSameMoment(
      () =>
        service.recordRepayment(
          'EADV-1',
          {
            kind: 'bank',
            amount: 30000,
            paidOn: '2027-01-10',
            reference: 'B1',
          },
          other,
        ),
      () =>
        service.recordRepayment(
          'EADV-1',
          {
            kind: 'cash',
            amount: 30000,
            paidOn: '2027-01-10',
            reference: 'C1',
          },
          third,
        ),
    );
    expect(won).toEqual([{ remaining: 10000 }]);
    expect(refused).toEqual([
      expect.objectContaining({
        message: 'At most Rs. 10,000 can be repaid.',
      }),
    ]);
    expect(
      [...recoveries.rows.values()].filter((x) => x.kind !== 'settlement'),
    ).toHaveLength(1);
  });

  it('a failed audit write cancels a repayment: no recovery row, the status unchanged', async () => {
    const { service, advances, recoveries, audit } = setup();
    audit.record.mockRejectedValueOnce(new Error('audit table unavailable'));
    await expect(
      service.recordRepayment(
        'EADV-1',
        { kind: 'cash', amount: 40000, paidOn: '2027-01-10', reference: 'C1' },
        other,
      ),
    ).rejects.toThrow('audit table unavailable');
    expect(recoveries.rows.size).toBe(1);
    expect(advances.rows.get('EADV-1')!.status).toBe('recovering');
  });
});

describe('EstateAdvancePlanService — separated by factory (F4)', () => {
  it("another factory's advance is 404 for a reschedule request, and nothing is written", async () => {
    const { service, reschedules, audit } = setup();
    await expect(
      service.requestReschedule(
        'EADV-1',
        { installmentAmount: 8000, startMonth: '2027-02', note: 'x' },
        officerB,
      ),
    ).rejects.toThrow(new NotFoundException('No estate advance "EADV-1".'));
    expect(reschedules.rows.size).toBe(0);
    expect(audit.record).not.toHaveBeenCalled();
  });

  it("another factory's Approver gets 404 deciding a reschedule: still Pending, the plan unchanged", async () => {
    const { service, advances, reschedules, audit, world } = setup();
    const r = await service.requestReschedule(
      'EADV-1',
      { installmentAmount: 8000, startMonth: '2027-02', note: 'Poor season' },
      officer,
    );
    audit.record.mockClear();
    await expect(
      service.decideReschedule('EADV-1', r.id, { decision: 'approve' }, otherB),
    ).rejects.toThrow(new NotFoundException('No estate advance "EADV-1".'));
    expect(reschedules.rows.get(r.id)!.status).toBe('Pending');
    expect(advances.rows.get('EADV-1')!.installmentAmount).toBe('10000');
    expect(audit.record).not.toHaveBeenCalled();
    expect(world.notifications.rows).toEqual([]);
  });

  it("another factory's repayment is 404: no recovery row, the balance unchanged", async () => {
    const { service, recoveries, audit } = setup();
    await expect(
      service.recordRepayment(
        'EADV-1',
        {
          kind: 'cash',
          amount: 1000,
          paidOn: '2026-12-20',
          reference: 'R-1',
        },
        officerB,
      ),
    ).rejects.toThrow(new NotFoundException('No estate advance "EADV-1".'));
    expect(recoveries.rows.size).toBe(1);
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('the factory check is the locked read inside the transaction (one SELECT … FOR UPDATE)', async () => {
    const { service, advances } = setup();
    const findOne = jest.spyOn(advances, 'findOne');
    await service.recordRepayment(
      'EADV-1',
      { kind: 'cash', amount: 1000, paidOn: '2026-12-20', reference: 'R-2' },
      officer,
    );
    expect(findOne).toHaveBeenCalledWith({
      where: { id: 'EADV-1', factoryId: 1 },
      lock: { mode: 'pessimistic_write' },
    });
  });
});
