import {
  Check,
  Column,
  Entity,
  ForeignKey,
  Index,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { Factory } from '../users/factory.entity';
import { User } from '../users/user.entity';
import type { BankFileStatus, PayeeType } from './bank-file-rules';

/** One row of the left-out list as it was when the file was created. Never an account number. */
export interface LeftOutSnapshot {
  name: string;
  /** null: the payment wasn't final yet */
  amount: string | null;
  reason: string;
}

/**
 * A bank payment file: the payments of one payee type and one month, for one factory. Creating it
 * pays nobody and marks nothing as paid. The spreadsheet is built from `bank_payment_file_lines`
 * at each download and never stored. Cancelling takes two people (also a CHECK here).
 */
@Entity('bank_payment_files')
@Check(
  'bank_payment_files_payee_type_check',
  `"payee_type" IN ('owners', 'staff')`,
)
@Check(
  'bank_payment_files_status_check',
  `"status" IN ('active', 'cancel_requested', 'cancelled')`,
)
@Check(
  'bank_payment_files_month_check',
  `"month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`,
)
@Check(
  'bank_payment_files_totals_check',
  `"payment_count" > 0 AND "total_amount" > 0`,
)
@Check(
  'bank_payment_files_cancel_check',
  `"status" = 'active' OR ("cancel_requested_by_user_id" IS NOT NULL AND "cancel_reason" IS NOT NULL)`,
)
@Check(
  'bank_payment_files_two_people_check',
  `("status" <> 'cancelled' OR "cancel_decided_by_user_id" IS NOT NULL) AND ("cancel_decided_by_user_id" IS NULL OR "cancel_decided_by_user_id" <> "cancel_requested_by_user_id")`,
)
// the lines' foreign key points at (id, status), so a line always carries its file's status
@Unique('bank_payment_files_id_status_key', ['id', 'status'])
@Index('idx_bank_payment_files_factory', ['factoryId', 'month'])
export class BankPaymentFileEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'factory_id', type: 'int' })
  @ForeignKey(() => Factory, {
    name: 'bank_payment_files_factory_id_fkey',
    onDelete: 'RESTRICT',
  })
  factoryId: number;

  @Column({ name: 'payee_type', type: 'varchar', length: 10 })
  payeeType: PayeeType;

  /** 'YYYY-MM' */
  @Column({ type: 'varchar', length: 7 })
  month: string;

  @Column({ type: 'varchar', length: 20, default: 'active' })
  status: BankFileStatus;

  @Column({ name: 'payment_count', type: 'int' })
  paymentCount: number;

  @Column({ name: 'total_amount', type: 'decimal', precision: 14, scale: 2 })
  totalAmount: string;

  /** who was left out and why, as it was when the file was created (the Excel file's second sheet) */
  @Column({ name: 'left_out', type: 'jsonb' })
  leftOut: LeftOutSnapshot[];

  @Column({ name: 'created_by_user_id', type: 'int' })
  @ForeignKey(() => User, {
    name: 'bank_payment_files_created_by_user_id_fkey',
  })
  createdByUserId: number;

  @Column({ name: 'created_by', type: 'varchar', length: 100 })
  createdBy: string;

  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt: Date;

  @Column({ name: 'download_count', type: 'int', default: 0 })
  downloadCount: number;

  @Column({
    name: 'last_downloaded_by',
    type: 'varchar',
    length: 100,
    nullable: true,
  })
  lastDownloadedBy: string | null;

  @Column({ name: 'last_downloaded_at', type: 'timestamptz', nullable: true })
  lastDownloadedAt: Date | null;

  @Column({ name: 'cancel_requested_by_user_id', type: 'int', nullable: true })
  @ForeignKey(() => User, {
    name: 'bank_payment_files_cancel_requested_by_user_id_fkey',
  })
  cancelRequestedByUserId: number | null;

  @Column({
    name: 'cancel_requested_by',
    type: 'varchar',
    length: 100,
    nullable: true,
  })
  cancelRequestedBy: string | null;

  @Column({ name: 'cancel_requested_at', type: 'timestamptz', nullable: true })
  cancelRequestedAt: Date | null;

  @Column({ name: 'cancel_reason', type: 'text', nullable: true })
  cancelReason: string | null;

  /** who confirmed or refused the last request; `status` says which */
  @Column({ name: 'cancel_decided_by_user_id', type: 'int', nullable: true })
  @ForeignKey(() => User, {
    name: 'bank_payment_files_cancel_decided_by_user_id_fkey',
  })
  cancelDecidedByUserId: number | null;

  @Column({
    name: 'cancel_decided_by',
    type: 'varchar',
    length: 100,
    nullable: true,
  })
  cancelDecidedBy: string | null;

  @Column({ name: 'cancel_decided_at', type: 'timestamptz', nullable: true })
  cancelDecidedAt: Date | null;

  /** why a cancel request was refused */
  @Column({ name: 'cancel_refusal_note', type: 'text', nullable: true })
  cancelRefusalNote: string | null;
}
