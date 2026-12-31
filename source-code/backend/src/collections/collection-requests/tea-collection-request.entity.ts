import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  OneToMany,
  JoinColumn,
  Index,
  Check,
  UpdateDateColumn,
} from 'typeorm';

import { EstateEntity } from '../../estates/estate.entity';
import { PluckingCompletionReportEntity } from '../../plucking/plucking-completion-report.entity';
import { Factory } from '../../users/factory.entity';
import { User } from '../../users/user.entity';
import { CollectionRequestAssignmentEntity } from './tea-collection-request-assignment.entity';

export type CollectionRequestStatus =
  | 'open'
  | 'accepted'
  | 'collected'
  | 'delivered'
  | 'cancelled';

@Entity('tea_collection_requests')
// Indexes created by our migration
@Index('idx_collection_requests_estate_created', {
  synchronize: false,
})
@Index('idx_collection_requests_status_created', {
  synchronize: false,
})
@Index('idx_collection_requests_requested_by', ['requestedByUserId'])
@Index('idx_collection_requests_factory_created', ['factoryId', 'createdAt'])
@Index('idx_collection_requests_plucking_report', ['pluckingReportId'])
@Check(
  'chk_collection_requests_tea_weight_kg',
  `"tea_weight_kg" > 0 AND "tea_weight_kg" <> 'NaN'::numeric`,
)
// Request status constraint
@Check(
  'chk_collection_requests_status',
  `"status" IN (
    'open',
    'accepted',
    'collected',
    'delivered',
    'cancelled'
  )`,
)
// Cancellation timestamp constraint
@Check(
  'chk_collection_requests_cancelled_at',
  `("status" = 'cancelled') =
   ("cancelled_at" IS NOT NULL)`,
)
export class CollectionRequestEntity {
  @PrimaryGeneratedColumn('increment', {
    type: 'integer',
    name: 'id',
  })
  id!: number;

  // Estate relationship
  @Column({
    name: 'estate_id',
    type: 'integer',
  })
  estateId!: number;

  @ManyToOne(() => EstateEntity, {
    nullable: false,
    onDelete: 'RESTRICT',
  })
  @JoinColumn({
    name: 'estate_id',
    referencedColumnName: 'id',
    foreignKeyConstraintName: 'fk_collection_requests_estate',
  })
  estate!: EstateEntity;

  // The factory that collects (Multi-Factory-Addendum §4): one of the estate's approved links
  @Column({ name: 'factory_id', type: 'integer', nullable: true })
  factoryId!: number | null;

  @ManyToOne(() => Factory, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({
    name: 'factory_id',
    referencedColumnName: 'id',
    foreignKeyConstraintName: 'fk_collection_requests_factory',
  })
  factory!: Factory | null;

  // The plucking completion report this request was made for; empty when there is none
  @Column({ name: 'plucking_report_id', type: 'integer', nullable: true })
  pluckingReportId!: number | null;

  @ManyToOne(() => PluckingCompletionReportEntity, {
    nullable: true,
    onDelete: 'SET NULL',
  })
  @JoinColumn({
    name: 'plucking_report_id',
    referencedColumnName: 'id',
    foreignKeyConstraintName: 'fk_collection_requests_plucking_report',
  })
  pluckingReport!: PluckingCompletionReportEntity | null;

  // Request creator: estate owner or manager
  @Column({
    name: 'requested_by_user_id',
    type: 'integer',
  })
  requestedByUserId!: number;

  @ManyToOne(() => User, {
    nullable: false,
    onDelete: 'RESTRICT',
  })
  @JoinColumn({
    name: 'requested_by_user_id',
    referencedColumnName: 'id',
    foreignKeyConstraintName: 'fk_collection_requests_requested_by',
  })
  requestedBy!: User;

  @Column({
    name: 'tea_weight_kg',
    type: 'numeric',
    precision: 10,
    scale: 2,
    nullable: true,
  })
  teaWeightKg!: string | null;

  // Optional request notes
  @Column({
    name: 'notes',
    type: 'text',
    nullable: true,
  })
  notes!: string | null;

  // Request lifecycle
  @Column({
    name: 'status',
    type: 'varchar',
    length: 20,
    default: 'open',
  })
  status!: CollectionRequestStatus;

  // Timestamps
  @Column({
    name: 'created_at',
    type: 'timestamptz',
    default: () => 'NOW()',
  })
  createdAt!: Date;

  @UpdateDateColumn({
    name: 'updated_at',
    type: 'timestamptz',
    default: () => 'NOW()',
  })
  updatedAt!: Date;

  @Column({
    name: 'cancelled_at',
    type: 'timestamptz',
    nullable: true,
  })
  cancelledAt!: Date | null;

  @Column({
    name: 'cancellation_reason',
    type: 'text',
    nullable: true,
  })
  cancellationReason!: string | null;

  @Column({
    name: 'cancelled_by_user_id',
    type: 'integer',
    nullable: true,
  })
  cancelledByUserId!: number | null;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({
    name: 'cancelled_by_user_id',
    referencedColumnName: 'id',
    foreignKeyConstraintName: 'fk_collection_requests_cancelled_by',
  })
  cancelledBy!: User | null;

  // Agent assignment relationship
  @OneToMany(
    () => CollectionRequestAssignmentEntity,
    (assignment) => assignment.request,
  )
  assignments!: CollectionRequestAssignmentEntity[];
}
