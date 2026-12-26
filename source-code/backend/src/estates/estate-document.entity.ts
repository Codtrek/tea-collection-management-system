import {
  Column,
  Entity,
  ForeignKey,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Factory } from '../users/factory.entity';
import { EstateEntity } from './estate.entity';

/** Document metadata only — file upload storage (Cloudinary) is deferred, same as Collections photos. */
@Entity('estate_documents')
@Index('idx_estate_documents_estate', ['estateId'])
@Index('idx_estate_documents_factory', ['factoryId'])
export class EstateDocumentEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'estate_id', type: 'int' })
  @ForeignKey(() => EstateEntity, { name: 'estate_documents_estate_id_fkey' })
  estateId: number;

  @Column({ type: 'varchar', length: 255 })
  name: string;

  @Column({
    name: 'uploaded_on',
    type: 'date',
    default: () => 'CURRENT_DATE',
  })
  uploadedOn: string;

  /** The factory this row belongs to, set when it is created (`common/factory-stamp.subscriber.ts`). */
  @Column({ name: 'factory_id', type: 'int', nullable: true })
  @ForeignKey(() => Factory, {
    name: 'estate_documents_factory_id_fkey',
    onDelete: 'RESTRICT',
  })
  factoryId?: number | null;
}
