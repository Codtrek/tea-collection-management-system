import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateOtpVerifications1794400029000 implements MigrationInterface {
  name = 'CreateOtpVerifications1794400029000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
CREATE TABLE otp_verifications (
  id SERIAL NOT NULL,
  user_id INTEGER NOT NULL,
  otp_hash VARCHAR(255) NOT NULL,
  purpose VARCHAR(40) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  is_used BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT otp_verifications_pkey PRIMARY KEY (id),
  CONSTRAINT otp_verifications_user_id_fkey
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT otp_verifications_attempt_count_check CHECK (attempt_count >= 0)
);

CREATE UNIQUE INDEX uq_otp_verifications_active_user_purpose
  ON otp_verifications (user_id, purpose)
  WHERE is_active = TRUE;
`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE otp_verifications');
  }
}
