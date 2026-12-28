import {
  Check,
  Column,
  Entity,
  ForeignKey,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { EstateEmployee } from '../users/estate-employee.entity';

/**
 * Maps `public.plucking_employees` (baseline): the plucker side of an `estate_employees` row
 * with role `plucking_employee`. Names mirror the baseline, so TypeORM keeps them.
 */
@Entity('plucking_employees')
@Check(
  'plucking_employees_rating_check',
  `"rating" >= (0)::numeric AND "rating" <= (5)::numeric`,
)
export class PluckingEmployeeEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /** UNIQUE via `plucking_employees_employee_id_key`. */
  @Column({ name: 'employee_id', type: 'integer', unique: true })
  @ForeignKey(() => EstateEmployee, {
    name: 'plucking_employees_employee_id_fkey',
  })
  employeeId: number;

  @Column({
    name: 'total_weight_plucked_lifetime',
    type: 'numeric',
    precision: 10,
    scale: 2,
    nullable: true,
    default: 0,
  })
  totalWeightPluckedLifetime: string | null;

  @Column({
    name: 'avg_monthly_plucking_weight',
    type: 'numeric',
    precision: 10,
    scale: 2,
    nullable: true,
    default: 0,
  })
  avgMonthlyPluckingWeight: string | null;

  @Column({ type: 'numeric', precision: 3, scale: 2, nullable: true })
  rating: string | null;
}
