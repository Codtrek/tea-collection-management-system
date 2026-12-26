import {
  Check,
  Column,
  Entity,
  ForeignKey,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { PayrollRunEntity } from '../employees/payroll-run.entity';
import { SettlementEntity } from '../estates/settlement.entity';
import { Factory } from '../users/factory.entity';
import { User } from '../users/user.entity';
import type { LeaveOutReason, PaymentChoice } from './bank-file-rules';

/**
 * What someone decided by hand about one payment, and why:
 * - `left_out`: it stays out of every file, for one of the fixed reasons.
 * - `added`: its payment method was never recorded, and someone checked that it still has to be
 *   paid by bank. The note says why.
 * It holds until someone undoes it (`undone_at`); the row is kept as history. A payment has at most
 * one open choice.
 */
@Entity('bank_payment_choices')
@Check(
  'bank_payment_choices_one_source_check',
  `("settlement_id" IS NULL) <> ("payroll_run_id" IS NULL)`,
)
@Check('bank_payment_choices_choice_check', `"choice" IN ('left_out', 'added')`)
@Check(
  'bank_payment_choices_reason_check',
  `("choice" = 'left_out') = ("reason" IS NOT NULL) AND "reason" IN ('paid_another_way', 'details_being_checked', 'on_hold', 'other')`,
)
@Check(
  'bank_payment_choices_note_check',
  `"note" IS NOT NULL OR ("choice" = 'left_out' AND "reason" <> 'other')`,
)
@Check(
  'bank_payment_choices_undone_check',
  `("undone_at" IS NULL) = ("undone_by_user_id" IS NULL)`,
)
@Index('bank_payment_choices_settlement_open_key', ['settlementId'], {
  unique: true,
  where: `(undone_at IS NULL)`,
})
@Index('bank_payment_choices_payroll_open_key', ['payrollRunId'], {
  unique: true,
  where: `(undone_at IS NULL)`,
})
@Index('idx_bank_payment_choices_factory', ['factoryId'])
export class BankPaymentChoiceEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'factory_id', type: 'int' })
  @ForeignKey(() => Factory, {
    name: 'bank_payment_choices_factory_id_fkey',
    onDelete: 'RESTRICT',
  })
  factoryId: number;

  @Column({
    name: 'settlement_id',
    type: 'varchar',
    length: 20,
    nullable: true,
  })
  @ForeignKey(() => SettlementEntity, {
    name: 'bank_payment_choices_settlement_id_fkey',
    onDelete: 'RESTRICT',
  })
  settlementId: string | null;

  @Column({
    name: 'payroll_run_id',
    type: 'varchar',
    length: 20,
    nullable: true,
  })
  @ForeignKey(() => PayrollRunEntity, {
    name: 'bank_payment_choices_payroll_run_id_fkey',
    onDelete: 'RESTRICT',
  })
  payrollRunId: string | null;

  @Column({ type: 'varchar', length: 10 })
  choice: PaymentChoice;

  /** left out: one of the fixed reasons; added: empty, the note says why */
  @Column({ type: 'varchar', length: 30, nullable: true })
  reason: LeaveOutReason | null;

  @Column({ type: 'varchar', length: 300, nullable: true })
  note: string | null;

  @Column({ name: 'made_by_user_id', type: 'int' })
  @ForeignKey(() => User, {
    name: 'bank_payment_choices_made_by_user_id_fkey',
  })
  madeByUserId: number;

  @Column({ name: 'made_by', type: 'varchar', length: 100 })
  madeBy: string;

  @Column({ name: 'made_at', type: 'timestamptz', default: () => 'now()' })
  madeAt: Date;

  @Column({ name: 'undone_by_user_id', type: 'int', nullable: true })
  @ForeignKey(() => User, {
    name: 'bank_payment_choices_undone_by_user_id_fkey',
  })
  undoneByUserId: number | null;

  @Column({ name: 'undone_by', type: 'varchar', length: 100, nullable: true })
  undoneBy: string | null;

  @Column({ name: 'undone_at', type: 'timestamptz', nullable: true })
  undoneAt: Date | null;
}
