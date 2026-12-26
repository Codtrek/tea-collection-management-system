import type { MigrationInterface, QueryRunner } from 'typeorm';

/** The notification types as 1794400040000 (PortalInbox) left them. */
const BEFORE = [
  'delivery_confirmation',
  'otp',
  'complaint',
  'fertilizer_approval',
  'payment_update',
  'collection_complete',
  'no_agents',
  'cover_request',
  'cover_response',
  'missed_checkin',
  'route_reassigned',
  'exception_request',
  'delivery_graded',
  'grade_correction',
  'fertilizer_update',
  'holiday_declared',
  'holiday_request',
  'holiday_cancelled',
  'membership_decision',
  'advance_decided',
  'advance_reschedule_decided',
  'estate_advance_reschedule_decided',
  'pay_change_decided',
  'holiday_request_decided',
  'holiday_changed',
  'payroll_processed',
  'settlement_processed',
  'grade_correction_decided',
];

/** Portal inbox: a Manager is asked to confirm a cancel, and the person who asked hears back. */
const BANK_FILE_TYPES = [
  'bank_file_cancel_requested',
  'bank_file_cancel_decided',
];

const typeCheck = (types: string[]) => `
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check CHECK (type IN (${types
  .map((t) => `'${t}'`)
  .join(', ')}));
`;

/**
 * Bank payment files (docs/specs/Bank-File-Addendum.md): four new tables, two permissions and two
 * inbox types. No existing row changes.
 * - `bank_payment_files` and `bank_payment_file_lines`: a file, and a copy of each payment in it.
 *   A line carries its file's status through a foreign key, and the partial unique indexes let a
 *   settlement or payroll row be in only one file that isn't cancelled.
 * - `bank_payment_left_out`: payments someone kept out of the files, with the reason.
 * - `bank_file_settings`: the first month each factory makes files for. It starts empty, and no
 *   file can be made until the Administrator sets it.
 *
 * Down: drops the tables, permissions and inbox rows. It STOPS first if a file isn't cancelled:
 * those files are the only record of which payments may already be with the bank.
 */
export class BankPaymentFiles1798278883513 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "bank_file_settings" ("factory_id" integer NOT NULL, "start_month" character varying(7) NOT NULL, "set_by_user_id" integer NOT NULL, "set_by" character varying(100) NOT NULL, "set_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "bank_file_settings_start_month_check" CHECK ("start_month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'), CONSTRAINT "PK_a61cdadc8ace85c5167fb282db6" PRIMARY KEY ("factory_id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "bank_payment_files" ("id" SERIAL NOT NULL, "factory_id" integer NOT NULL, "payee_type" character varying(10) NOT NULL, "month" character varying(7) NOT NULL, "status" character varying(20) NOT NULL DEFAULT 'active', "payment_count" integer NOT NULL, "total_amount" numeric(14,2) NOT NULL, "left_out" jsonb NOT NULL, "created_by_user_id" integer NOT NULL, "created_by" character varying(100) NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "download_count" integer NOT NULL DEFAULT '0', "last_downloaded_by" character varying(100), "last_downloaded_at" TIMESTAMP WITH TIME ZONE, "cancel_requested_by_user_id" integer, "cancel_requested_by" character varying(100), "cancel_requested_at" TIMESTAMP WITH TIME ZONE, "cancel_reason" text, "cancel_decided_by_user_id" integer, "cancel_decided_by" character varying(100), "cancel_decided_at" TIMESTAMP WITH TIME ZONE, "cancel_refusal_note" text, CONSTRAINT "bank_payment_files_id_status_key" UNIQUE ("id", "status"), CONSTRAINT "bank_payment_files_two_people_check" CHECK (("status" <> 'cancelled' OR "cancel_decided_by_user_id" IS NOT NULL) AND ("cancel_decided_by_user_id" IS NULL OR "cancel_decided_by_user_id" <> "cancel_requested_by_user_id")), CONSTRAINT "bank_payment_files_cancel_check" CHECK ("status" = 'active' OR ("cancel_requested_by_user_id" IS NOT NULL AND "cancel_reason" IS NOT NULL)), CONSTRAINT "bank_payment_files_totals_check" CHECK ("payment_count" > 0 AND "total_amount" > 0), CONSTRAINT "bank_payment_files_month_check" CHECK ("month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'), CONSTRAINT "bank_payment_files_status_check" CHECK ("status" IN ('active', 'cancel_requested', 'cancelled')), CONSTRAINT "bank_payment_files_payee_type_check" CHECK ("payee_type" IN ('owners', 'staff')), CONSTRAINT "PK_76944dc2f2d06b5fd4ab4caaaaa" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_bank_payment_files_factory" ON "bank_payment_files" ("factory_id", "month")`,
    );
    await queryRunner.query(
      `CREATE TABLE "bank_payment_file_lines" ("id" SERIAL NOT NULL, "file_id" integer NOT NULL, "file_status" character varying(20) NOT NULL DEFAULT 'active', "factory_id" integer NOT NULL, "settlement_id" character varying(20), "payroll_run_id" character varying(20), "position" integer NOT NULL, "payee_name" character varying(100) NOT NULL, "description" character varying(150) NOT NULL, "bank_name" character varying(100) NOT NULL, "bank_branch" character varying(100) NOT NULL, "account_number" character varying(50) NOT NULL, "amount" numeric(12,2) NOT NULL, "reference" character varying(20) NOT NULL, CONSTRAINT "bank_payment_file_lines_account_check" CHECK ("account_number" ~ '^[0-9]+$'), CONSTRAINT "bank_payment_file_lines_amount_check" CHECK ("amount" > 0), CONSTRAINT "bank_payment_file_lines_one_source_check" CHECK (("settlement_id" IS NULL) <> ("payroll_run_id" IS NULL)), CONSTRAINT "PK_84300b81b58fe3648bd6fc5bff8" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_bank_payment_file_lines_file" ON "bank_payment_file_lines" ("file_id")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "bank_payment_file_lines_payroll_live_key" ON "bank_payment_file_lines" ("payroll_run_id") WHERE ((file_status)::text <> 'cancelled'::text)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "bank_payment_file_lines_settlement_live_key" ON "bank_payment_file_lines" ("settlement_id") WHERE ((file_status)::text <> 'cancelled'::text)`,
    );
    await queryRunner.query(
      `CREATE TABLE "bank_payment_left_out" ("id" SERIAL NOT NULL, "factory_id" integer NOT NULL, "settlement_id" character varying(20), "payroll_run_id" character varying(20), "reason" character varying(30) NOT NULL, "note" character varying(300), "left_out_by_user_id" integer NOT NULL, "left_out_by" character varying(100) NOT NULL, "left_out_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "put_back_by_user_id" integer, "put_back_by" character varying(100), "put_back_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "bank_payment_left_out_put_back_check" CHECK (("put_back_at" IS NULL) = ("put_back_by_user_id" IS NULL)), CONSTRAINT "bank_payment_left_out_note_check" CHECK ("reason" <> 'other' OR "note" IS NOT NULL), CONSTRAINT "bank_payment_left_out_reason_check" CHECK ("reason" IN ('paid_another_way', 'details_being_checked', 'on_hold', 'other')), CONSTRAINT "bank_payment_left_out_one_source_check" CHECK (("settlement_id" IS NULL) <> ("payroll_run_id" IS NULL)), CONSTRAINT "PK_042e980a12bb543325b5525c088" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_bank_payment_left_out_factory" ON "bank_payment_left_out" ("factory_id")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "bank_payment_left_out_payroll_open_key" ON "bank_payment_left_out" ("payroll_run_id") WHERE (put_back_at IS NULL)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "bank_payment_left_out_settlement_open_key" ON "bank_payment_left_out" ("settlement_id") WHERE (put_back_at IS NULL)`,
    );
    await queryRunner.query(
      `ALTER TABLE "bank_file_settings" ADD CONSTRAINT "bank_file_settings_factory_id_fkey" FOREIGN KEY ("factory_id") REFERENCES "factories"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "bank_file_settings" ADD CONSTRAINT "bank_file_settings_set_by_user_id_fkey" FOREIGN KEY ("set_by_user_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "bank_payment_files" ADD CONSTRAINT "bank_payment_files_factory_id_fkey" FOREIGN KEY ("factory_id") REFERENCES "factories"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "bank_payment_files" ADD CONSTRAINT "bank_payment_files_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "bank_payment_files" ADD CONSTRAINT "bank_payment_files_cancel_requested_by_user_id_fkey" FOREIGN KEY ("cancel_requested_by_user_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "bank_payment_files" ADD CONSTRAINT "bank_payment_files_cancel_decided_by_user_id_fkey" FOREIGN KEY ("cancel_decided_by_user_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "bank_payment_file_lines" ADD CONSTRAINT "bank_payment_file_lines_factory_id_fkey" FOREIGN KEY ("factory_id") REFERENCES "factories"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "bank_payment_file_lines" ADD CONSTRAINT "bank_payment_file_lines_settlement_id_fkey" FOREIGN KEY ("settlement_id") REFERENCES "settlements"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "bank_payment_file_lines" ADD CONSTRAINT "bank_payment_file_lines_payroll_run_id_fkey" FOREIGN KEY ("payroll_run_id") REFERENCES "payroll_runs"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "bank_payment_file_lines" ADD CONSTRAINT "bank_payment_file_lines_file_fkey" FOREIGN KEY ("file_id", "file_status") REFERENCES "bank_payment_files"("id","status") ON DELETE RESTRICT ON UPDATE CASCADE`,
    );
    await queryRunner.query(
      `ALTER TABLE "bank_payment_left_out" ADD CONSTRAINT "bank_payment_left_out_factory_id_fkey" FOREIGN KEY ("factory_id") REFERENCES "factories"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "bank_payment_left_out" ADD CONSTRAINT "bank_payment_left_out_settlement_id_fkey" FOREIGN KEY ("settlement_id") REFERENCES "settlements"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "bank_payment_left_out" ADD CONSTRAINT "bank_payment_left_out_payroll_run_id_fkey" FOREIGN KEY ("payroll_run_id") REFERENCES "payroll_runs"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "bank_payment_left_out" ADD CONSTRAINT "bank_payment_left_out_left_out_by_user_id_fkey" FOREIGN KEY ("left_out_by_user_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "bank_payment_left_out" ADD CONSTRAINT "bank_payment_left_out_put_back_by_user_id_fkey" FOREIGN KEY ("put_back_by_user_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(`
INSERT INTO role_permissions (role, module, level) VALUES
    ('Administrator',    'bankFiles',       'approve'),
    ('Officer',          'bankFiles',       'none'),
    ('Manager',          'bankFiles',       'view'),
    ('ReceivingOfficer', 'bankFiles',       'none'),
    ('Administrator',    'bankFilesCancel', 'view'),
    ('Officer',          'bankFilesCancel', 'none'),
    ('Manager',          'bankFilesCancel', 'approve'),
    ('ReceivingOfficer', 'bankFilesCancel', 'none')
ON CONFLICT (role, module) DO NOTHING;
`);
    await queryRunner.query(typeCheck([...BEFORE, ...BANK_FILE_TYPES]));
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const [{ n }] = (await queryRunner.query(
      `SELECT count(*)::int AS n FROM bank_payment_files WHERE status <> 'cancelled'`,
    )) as Array<{ n: number }>;
    if (n > 0) {
      throw new Error(
        `BankPaymentFiles stopped: ${n} bank payment file(s) are not cancelled. Undoing this would lose the record of which payments are already in a file. Nothing was changed.`,
      );
    }
    await queryRunner.query(
      `DELETE FROM notifications WHERE type IN (${BANK_FILE_TYPES.map((t) => `'${t}'`).join(', ')})`,
    );
    await queryRunner.query(typeCheck(BEFORE));
    await queryRunner.query(
      `DELETE FROM role_permissions WHERE module IN ('bankFiles', 'bankFilesCancel')`,
    );
    await queryRunner.query(`DROP TABLE "bank_payment_left_out"`);
    await queryRunner.query(`DROP TABLE "bank_payment_file_lines"`);
    await queryRunner.query(`DROP TABLE "bank_payment_files"`);
    await queryRunner.query(`DROP TABLE "bank_file_settings"`);
  }
}
