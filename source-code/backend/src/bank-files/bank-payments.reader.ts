import { Injectable } from '@nestjs/common';
import { type EntityManager, In, IsNull, Not } from 'typeorm';
import { formatEmployeeId } from '../employees/employee-map';
import { EmployeeEntity } from '../employees/employee.entity';
import { PayrollRunEntity } from '../employees/payroll-run.entity';
import { formatEstateId, settlementNet } from '../estates/estate-map';
import { EstateEntity } from '../estates/estate.entity';
import { EstateOwnerEntity } from '../estates/estate-owner.entity';
import { SettlementEntity } from '../estates/settlement.entity';
import { keyToLabel } from '../reports/reports-map';
import { BankPaymentFileLineEntity } from './bank-payment-file-line.entity';
import { BankPaymentChoiceEntity } from './bank-payment-choice.entity';
import {
  toCents,
  type PayeeType,
  type PaymentCandidate,
} from './bank-file-rules';

/** The table and columns behind each payee type. */
export const SOURCES = {
  owners: { entity: SettlementEntity, link: 'settlementId' },
  staff: { entity: PayrollRunEntity, link: 'payrollRunId' },
} as const;

const clean = (s: string | null | undefined) => s?.trim() ?? '';
const byId = <T extends { id: unknown }>(xs: T[]) =>
  new Map(xs.map((x) => [x.id, x]));

/**
 * Reads a month's settlements or payroll rows of one factory as payment candidates. Amounts are
 * the stored figures the settlement and payroll pages show, never recalculated. Reads through
 * the manager it is given, so inside a transaction it sees the locked rows.
 */
@Injectable()
export class BankPaymentsReader {
  async read(
    m: EntityManager,
    factoryId: number,
    type: PayeeType,
    month: string,
  ): Promise<PaymentCandidate[]> {
    const period = keyToLabel(month);
    const rows =
      type === 'owners'
        ? await this.settlements(m, factoryId, period)
        : await this.payroll(m, factoryId, period);
    const ids = rows.map((r) => r.sourceId);
    if (ids.length === 0) return [];

    const { link } = SOURCES[type];
    const lines = await m.getRepository(BankPaymentFileLineEntity).find({
      where: { [link]: In(ids), fileStatus: Not('cancelled') },
    });
    const choices = await m.getRepository(BankPaymentChoiceEntity).find({
      where: { [link]: In(ids), undoneAt: IsNull() },
    });
    const inFile = new Map(lines.map((l) => [l[link], l.fileId]));
    const byPayment = new Map(choices.map((c) => [c[link], c]));
    return rows.map((r) => {
      const c = byPayment.get(r.sourceId);
      return {
        ...r,
        inFile: inFile.get(r.sourceId) ?? null,
        added:
          c?.choice === 'added'
            ? { id: c.id, note: c.note!, by: c.madeBy, at: c.madeAt }
            : null,
        leftOut:
          c?.choice === 'left_out'
            ? {
                id: c.id,
                reason: c.reason!,
                note: c.note,
                by: c.madeBy,
                at: c.madeAt,
              }
            : null,
      };
    });
  }

  private async settlements(
    m: EntityManager,
    factoryId: number,
    period: string,
  ): Promise<PaymentCandidate[]> {
    const rows = await m
      .getRepository(SettlementEntity)
      .find({ where: { factoryId, period } });
    const estates = byId(
      await m
        .getRepository(EstateEntity)
        .find({ where: { id: In(rows.map((r) => r.estateId)) } }),
    );
    const owners = byId(
      await m.getRepository(EstateOwnerEntity).find({
        where: { id: In([...estates.values()].map((e) => e.ownerId)) },
      }),
    );
    return rows.map((s) => {
      const estate = estates.get(s.estateId);
      return {
        sourceId: s.id,
        personId: s.estateId,
        payeeName: clean(owners.get(estate?.ownerId ?? 0)?.name),
        description: `${s.estateName} (${formatEstateId(s.estateId)})`,
        cents: toCents(settlementNet(s)),
        state:
          s.status === 'processed'
            ? 'final'
            : s.status === 'legacy'
              ? 'legacy'
              : 'draft',
        // an old draft without the generator's calculation is priced on the settlement page
        amountKnown: s.status !== 'pending' || s.calculation != null,
        method: estate?.paymentMethod ?? 'bank',
        processedMethod: s.payoutMethod,
        bankName: clean(estate?.bankName),
        bankBranch: clean(estate?.bankBranch),
        accountNumber: clean(estate?.bankAccount),
        inFile: null,
        added: null,
        leftOut: null,
      };
    });
  }

  private async payroll(
    m: EntityManager,
    factoryId: number,
    period: string,
  ): Promise<PaymentCandidate[]> {
    const rows = await m
      .getRepository(PayrollRunEntity)
      .find({ where: { factoryId, period } });
    const people = byId(
      await m
        .getRepository(EmployeeEntity)
        .find({ where: { id: In(rows.map((r) => r.employeeId)) } }),
    );
    return rows.map((r) => {
      const e = people.get(r.employeeId);
      return {
        sourceId: r.id,
        personId: r.employeeId,
        payeeName: clean(e?.name),
        description: `${formatEmployeeId(r.employeeId)}${e?.role ? ` · ${e.role}` : ''}`,
        cents:
          toCents(r.gross) -
          toCents(r.deductionsAdvances) -
          toCents(r.deductionsOther),
        state: r.status === 'Processed' ? 'final' : 'draft',
        amountKnown: true,
        method: e?.paymentMethod ?? 'bank',
        processedMethod: r.payoutMethod,
        bankName: clean(e?.bankName),
        bankBranch: clean(e?.bankBranch),
        accountNumber: clean(e?.bankAccount),
        inFile: null,
        added: null,
        leftOut: null,
      };
    });
  }
}
