import {
  Check,
  Column,
  Entity,
  ForeignKey,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { EstateEntity } from '../estates/estate.entity';
import { User } from './user.entity';

/**
 * Maps `public.estate_employees`. The Neon `dev` schema (captured in
 * `src/migrations/baseline.sql`) is the source of truth: column types, lengths,
 * nullability, defaults and constraint names here mirror it exactly.
 *
 * TypeORM matches CHECK constraints, foreign keys and indexes by name and drops
 * any it does not know, so those names must stay identical to the database's.
 */
@Entity('estate_employees')
@Check(
  'estate_employees_role_check',
  `"role" IN ('manager', 'plucking_employee')`,
)
/** A plucker may have no login, NIC or birth date (#219); a manager must have all three. */
@Check(
  'estate_employees_identity_check',
  `"role" = 'plucking_employee' OR ("user_id" IS NOT NULL AND "nic" IS NOT NULL AND "date_of_birth" IS NOT NULL)`,
)
export class EstateEmployee {
  @PrimaryGeneratedColumn()
  id: number;

  /** One employee profile per user: UNIQUE via `estate_employees_user_id_key`. Empty for a plucker. */
  @Column({ type: 'integer', unique: true, nullable: true })
  @ForeignKey(() => User, { name: 'estate_employees_user_id_fkey' })
  user_id: number | null;

  @Column({ type: 'integer' })
  @ForeignKey(() => EstateEntity, { name: 'estate_employees_estate_id_fkey' })
  @Index('idx_estate_employees_estate')
  estate_id: number;

  @Column({ type: 'varchar', length: 100 })
  name: string;

  /** DATE: TypeORM hydrates it as a `YYYY-MM-DD` string. Optional for a plucker. */
  @Column({ type: 'date', nullable: true })
  date_of_birth: string | null;

  /** UNIQUE via `estate_employees_nic_key`. Optional for a plucker. */
  @Column({ type: 'varchar', length: 20, unique: true, nullable: true })
  nic: string | null;

  /** A plucker's phone, when the manager has one. */
  @Column({
    name: 'contact_number',
    type: 'varchar',
    length: 20,
    nullable: true,
  })
  contact_number: string | null;

  @Column({ type: 'varchar', length: 30 })
  role: 'manager' | 'plucking_employee';

  @Column({ type: 'boolean', nullable: true, default: true })
  is_active: boolean | null;
}
