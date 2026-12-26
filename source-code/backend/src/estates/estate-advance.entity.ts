import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  ForeignKey,
  Index,
  PrimaryColumn,
} from 'typeorm';
import { Factory } from '../users/factory.entity';
import { EstateEntity } from './estate.entity';
import type { DbAdvanceStatus } from './estate-map';

/** EST-05/06 — money issued ahead of settlement, deducted by settlements per its repayment plan. */
@Entity('estate_advances')
@Check(
  'estate_advances_status_check',
  `"status" IN ('pending_deduction', 'deducted')`,
)
@Index('idx_estate_advances_estate', ['estateId'])
@Index('idx_estate_advances_factory', ['factoryId'])
export class EstateAdvanceEntity {
  /** Business key, e.g. 'EADV-2026-0031' — not a generated id. */
  @PrimaryColumn({ type: 'varchar', length: 20 })
  id: string;

  @Column({ name: 'estate_id', type: 'int' })
  @ForeignKey(() => EstateEntity, { name: 'estate_advances_estate_id_fkey' })
  estateId: number;

  @Column({ name: 'estate_name', type: 'varchar', length: 100 })
  estateName: string;

  @Column({ type: 'decimal', precision: 12, scale: 2 })
  amount: string;

  @Column({ type: 'text' })
  reason: string;

  @Column({ name: 'date_issued', type: 'date' })
  dateIssued: string;

  @Column({ name: 'issued_by', type: 'varchar', length: 100 })
  issuedBy: string;

  @Column({ type: 'varchar', length: 20, default: 'pending_deduction' })
  status: DbAdvanceStatus;

  /** Repayment plan (Estate-Owner-Advances-Addendum §4) — one installment a settlement period. */
  @Column({
    name: 'installment_amount',
    type: 'decimal',
    precision: 12,
    scale: 2,
    nullable: true,
  })
  installmentAmount: string | null;

  @Column({ name: 'installment_months', type: 'int', nullable: true })
  installmentMonths: number | null;

  /** 'December 2026' — the first settlement period it deducts from */
  @Column({ name: 'start_period', type: 'varchar', nullable: true, length: 30 })
  startPeriod: string | null;

  /** Nullable in the DB, but always filled by its `DEFAULT now()`. */
  @CreateDateColumn({ name: 'created_at', nullable: true })
  createdAt: Date;

  /** The factory this row belongs to, set when it is created (`common/factory-stamp.subscriber.ts`). */
  @Column({ name: 'factory_id', type: 'int', nullable: true })
  @ForeignKey(() => Factory, {
    name: 'estate_advances_factory_id_fkey',
    onDelete: 'RESTRICT',
  })
  factoryId?: number | null;
}
