import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity('uploaded_media')
export class UploadedMediaEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Index('IDX_uploaded_media_sha256', { unique: true })
  @Column({ type: 'varchar', length: 64 })
  sha256: string;

  @Column({ type: 'varchar', length: 255 })
  public_id: string;

  @Column({ type: 'text' })
  url: string;

  @Column({ type: 'varchar', length: 100 })
  mime_type: string;

  @Column({ type: 'integer', nullable: true })
  uploaded_by_user_id: number | null;

  @Column({ type: 'varchar', length: 64 })
  uploaded_by_role: string;

  @Column({ type: 'timestamptz', nullable: true })
  captured_at: Date | null;

  @Column({ type: 'double precision', nullable: true })
  latitude: number | null;

  @Column({ type: 'double precision', nullable: true })
  longitude: number | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}
