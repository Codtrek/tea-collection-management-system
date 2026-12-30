import {
  Column,
  Entity,
  ForeignKey,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

import { EstateEntity } from '../estates/estate.entity';
import { User } from '../users/user.entity';
import { PluckingEmployeeEntity } from './plucking-employee.entity';

/**
 * Maps `public.estate_worker_attendance`: whether an estate's worker was present on a day. One
 * row per worker per day; no row means the day isn't marked. The factory's own staff are in
 * `employee_attendance`.
 */
@Entity('estate_worker_attendance')
@Index('uq_estate_worker_attendance_worker_day', ['workerId', 'date'], {
  unique: true,
})
@Index('idx_estate_worker_attendance_estate_date', ['estateId', 'date'])
export class EstateWorkerAttendanceEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /** `plucking_employees.id`, the worker id the estate app uses. */
  @Column({ name: 'worker_id', type: 'integer' })
  @ForeignKey(() => PluckingEmployeeEntity, {
    name: 'estate_worker_attendance_worker_id_fkey',
  })
  workerId: number;

  @Column({ name: 'estate_id', type: 'integer' })
  @ForeignKey(() => EstateEntity, {
    name: 'estate_worker_attendance_estate_id_fkey',
  })
  estateId: number;

  /** DATE: a `YYYY-MM-DD` string. */
  @Column({ type: 'date' })
  date: string;

  @Column({ type: 'boolean' })
  present: boolean;

  /** The owner or manager who marked it. */
  @Column({ name: 'marked_by_user_id', type: 'integer' })
  @ForeignKey(() => User, {
    name: 'estate_worker_attendance_marked_by_fkey',
  })
  markedByUserId: number;

  @Column({ name: 'marked_at', type: 'timestamptz', default: () => 'now()' })
  markedAt: Date;

  /** Set when the mark is changed. */
  @Column({ name: 'updated_at', type: 'timestamptz', nullable: true })
  updatedAt: Date | null;
}
