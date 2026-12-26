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
import type { LeaveOutReason } from './bank-file-rules';

/**
 * A payment someone kept out of the bank files, with the reason. It stays out of every later file
 * until someone puts it back (`put_back_at`); the row is kept as history.
 */
@Entity('bank_payment_left_out')
@Check(
  'bank_payment_left_out_one_source_check',
  `("settlement_id" IS NULL) <> ("payroll_run_id" IS NULL)`,
)
@Check(
  'bank_payment_left_out_reason_check',
  `"reason" IN ('paid_another_way', 'details_being_checked', 'on_hold', 'other')`,
)
@Check(
  'bank_payment_left_out_note_check',
  `"reason" <> 'other' OR "note" IS NOT NULL`,
)
@Check(
  'bank_payment_left_out_put_back_check',
  `("put_back_at" IS NULL) = ("put_back_by_user_id" IS NULL)`,
)
@Index('bank_payment_left_out_settlement_open_key', ['settlementId'], {
  unique: true,
  where: `(put_back_at IS NULL)`,
})
@Index('bank_payment_left_out_payroll_open_key', ['payrollRunId'], {
  unique: true,
  where: `(put_back_at IS NULL)`,
})
@Index('idx_bank_payment_left_out_factory', ['factoryId'])
export class BankPaymentLeftOutEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'factory_id', type: 'int' })
  @ForeignKey(() => Factory, {
    name: 'bank_payment_left_out_factory_id_fkey',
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
    name: 'bank_payment_left_out_settlement_id_fkey',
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
    name: 'bank_payment_left_out_payroll_run_id_fkey',
    onDelete: 'RESTRICT',
  })
  payrollRunId: string | null;

  @Column({ type: 'varchar', length: 30 })
  reason: LeaveOutReason;

  @Column({ type: 'varchar', length: 300, nullable: true })
  note: string | null;

  @Column({ name: 'left_out_by_user_id', type: 'int' })
  @ForeignKey(() => User, {
    name: 'bank_payment_left_out_left_out_by_user_id_fkey',
  })
  leftOutByUserId: number;

  @Column({ name: 'left_out_by', type: 'varchar', length: 100 })
  leftOutBy: string;

  @Column({ name: 'left_out_at', type: 'timestamptz', default: () => 'now()' })
  leftOutAt: Date;

  @Column({ name: 'put_back_by_user_id', type: 'int', nullable: true })
  @ForeignKey(() => User, {
    name: 'bank_payment_left_out_put_back_by_user_id_fkey',
  })
  putBackByUserId: number | null;

  @Column({ name: 'put_back_by', type: 'varchar', length: 100, nullable: true })
  putBackBy: string | null;

  @Column({ name: 'put_back_at', type: 'timestamptz', nullable: true })
  putBackAt: Date | null;
}
