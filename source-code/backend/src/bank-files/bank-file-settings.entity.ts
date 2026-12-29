import { Check, Column, Entity, ForeignKey, PrimaryColumn } from 'typeorm';
import { Factory } from '../users/factory.entity';
import { User } from '../users/user.entity';

/**
 * The first month a factory makes bank payment files for. No row means none can be created yet:
 * payments of earlier months were made by hand, and the system has no record of that.
 */
@Entity('bank_file_settings')
@Check(
  'bank_file_settings_start_month_check',
  `"start_month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`,
)
export class BankFileSettingsEntity {
  @PrimaryColumn({ name: 'factory_id', type: 'int' })
  @ForeignKey(() => Factory, {
    name: 'bank_file_settings_factory_id_fkey',
    onDelete: 'RESTRICT',
  })
  factoryId: number;

  /** 'YYYY-MM' */
  @Column({ name: 'start_month', type: 'varchar', length: 7 })
  startMonth: string;

  @Column({ name: 'set_by_user_id', type: 'int' })
  @ForeignKey(() => User, { name: 'bank_file_settings_set_by_user_id_fkey' })
  setByUserId: number;

  @Column({ name: 'set_by', type: 'varchar', length: 100 })
  setBy: string;

  @Column({ name: 'set_at', type: 'timestamptz', default: () => 'now()' })
  setAt: Date;
}
