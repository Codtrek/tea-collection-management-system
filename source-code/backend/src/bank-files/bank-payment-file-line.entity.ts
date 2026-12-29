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
import type { BankFileStatus } from './bank-file-rules';
import { BankPaymentFileEntity } from './bank-payment-file.entity';

/**
 * One payment in a bank payment file: a copy of the payee's details and the amount as they were
 * when the file was created. The copied columns are never updated.
 *
 * `file_status` follows the file's own status through the foreign key (ON UPDATE CASCADE), and
 * the two partial unique indexes let a settlement or payroll row be in only one file that isn't
 * cancelled. That is the database's own rule against paying twice, whatever the code does.
 */
@Entity('bank_payment_file_lines')
@Check(
  'bank_payment_file_lines_one_source_check',
  `("settlement_id" IS NULL) <> ("payroll_run_id" IS NULL)`,
)
@Check('bank_payment_file_lines_amount_check', `"amount" > 0`)
@Check('bank_payment_file_lines_account_check', `"account_number" ~ '^[0-9]+$'`)
@ForeignKey(
  () => BankPaymentFileEntity,
  ['fileId', 'fileStatus'],
  ['id', 'status'],
  {
    name: 'bank_payment_file_lines_file_fkey',
    onDelete: 'RESTRICT',
    onUpdate: 'CASCADE',
  },
)
@Index('bank_payment_file_lines_settlement_live_key', ['settlementId'], {
  unique: true,
  where: `((file_status)::text <> 'cancelled'::text)`,
})
@Index('bank_payment_file_lines_payroll_live_key', ['payrollRunId'], {
  unique: true,
  where: `((file_status)::text <> 'cancelled'::text)`,
})
@Index('idx_bank_payment_file_lines_file', ['fileId'])
export class BankPaymentFileLineEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'file_id', type: 'int', update: false })
  fileId: number;

  /** Written once; after that only the database changes it, with the file. */
  @Column({
    name: 'file_status',
    type: 'varchar',
    length: 20,
    default: 'active',
    update: false,
  })
  fileStatus: BankFileStatus;

  @Column({ name: 'factory_id', type: 'int', update: false })
  @ForeignKey(() => Factory, {
    name: 'bank_payment_file_lines_factory_id_fkey',
    onDelete: 'RESTRICT',
  })
  factoryId: number;

  @Column({
    name: 'settlement_id',
    type: 'varchar',
    length: 20,
    nullable: true,
    update: false,
  })
  @ForeignKey(() => SettlementEntity, {
    name: 'bank_payment_file_lines_settlement_id_fkey',
    onDelete: 'RESTRICT',
  })
  settlementId: string | null;

  @Column({
    name: 'payroll_run_id',
    type: 'varchar',
    length: 20,
    nullable: true,
    update: false,
  })
  @ForeignKey(() => PayrollRunEntity, {
    name: 'bank_payment_file_lines_payroll_run_id_fkey',
    onDelete: 'RESTRICT',
  })
  payrollRunId: string | null;

  /** 1, 2, 3… in the order of the file */
  @Column({ type: 'int', update: false })
  position: number;

  @Column({ name: 'payee_name', type: 'varchar', length: 100, update: false })
  payeeName: string;

  /** what the payment is for, on screen: the estate, or the employee number */
  @Column({ type: 'varchar', length: 150, update: false })
  description: string;

  @Column({ name: 'bank_name', type: 'varchar', length: 100, update: false })
  bankName: string;

  @Column({ name: 'bank_branch', type: 'varchar', length: 100, update: false })
  bankBranch: string;

  /** Text, so leading zeros stay. Leaves the server only inside a downloaded file. */
  @Column({
    name: 'account_number',
    type: 'varchar',
    length: 50,
    update: false,
  })
  accountNumber: string;

  @Column({ type: 'decimal', precision: 12, scale: 2, update: false })
  amount: string;

  @Column({ type: 'varchar', length: 20, update: false })
  reference: string;
}
