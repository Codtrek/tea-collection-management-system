import { MigrationInterface, QueryRunner } from 'typeorm';

/** The notification type CHECK as 1794400040000 (PortalInbox) left it. */
const TYPES_BEFORE = [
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
/** #220: a manager's completion report and the owner's answers (dispatch/notification.entity.ts). */
const PLUCKING_TYPES = [
  'plucking_report_submitted',
  'plucking_report_returned',
  'plucking_report_resubmitted',
  'plucking_report_reviewed',
];
const typeCheck = (types: string[]) =>
  `ALTER TABLE "notifications" ADD CONSTRAINT "notifications_type_check" CHECK ("type" IN (${types.map((t) => `'${t}'`).join(', ')}))`;

/** Runs a count; stops the migration with `message` when it isn't 0. */
async function mustBeNone(
  queryRunner: QueryRunner,
  sql: string,
  message: (n: number) => string,
): Promise<void> {
  const [{ n }] = (await queryRunner.query(sql)) as Array<{ n: string }>;
  if (Number(n) > 0) throw new Error(message(Number(n)));
}

/**
 * #219 daily plucking records and #220 completion reports (both tables were unused until now).
 *
 * - `estate_employees`: `user_id`, `nic` and `date_of_birth` may be empty, for a plucker only:
 *   `estate_employees_identity_check` still requires all three for a manager. Adds `contact_number`.
 * - `daily_plucking_records`: the estate, who entered it and when, `updated_at`, `deleted_at`
 *   (a delete keeps the row), the report that holds the day; `manager_id` may be empty (an
 *   owner's entry); weight > 0 and <= 200; an (estate, date) index.
 * - `plucking_completion_reports`: status `submitted | returned | reviewed`; count, notes, who
 *   submitted, the return reason, returned/resubmitted/reviewed by and at; one per estate per day.
 * - New append-only tables `plucking_record_revisions` and `plucking_report_events`.
 * - Four notification types join the type CHECK.
 *
 * Existing rows (none are expected) get their estate from the worker and their author from the
 * manager. The migration stops, before changing anything, if a record can't be traced, a weight is
 * out of range or an estate has two reports for one day.
 *
 * Down stops if data only this version allows exists (a plucker without login, NIC or birth date,
 * an owner's entry, a returned report). It DELETES the four new notification types' rows first,
 * as 1794400040000 does for its own types, because the old CHECK refuses them.
 */
export class PluckingRecords1798311463673 implements MigrationInterface {
  name = 'PluckingRecords1798311463673';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await mustBeNone(
      queryRunner,
      `
            SELECT count(*) AS n FROM daily_plucking_records r
              LEFT JOIN plucking_employees p ON p.id = r.employee_id
              LEFT JOIN estate_employees e ON e.id = p.employee_id
              LEFT JOIN tea_estate_managers m ON m.id = r.manager_id
              LEFT JOIN estate_employees me ON me.id = m.employee_id
             WHERE e.estate_id IS NULL OR me.user_id IS NULL`,
      (n) =>
        `PluckingRecords stopped: ${n} plucking record(s) have no traceable estate or manager login. Nothing was changed.`,
    );
    await mustBeNone(
      queryRunner,
      `
            SELECT count(*) AS n FROM daily_plucking_records WHERE weight_kg <= 0 OR weight_kg > 200`,
      (n) =>
        `PluckingRecords stopped: ${n} plucking record(s) weigh 0 kg or less, or more than 200 kg. Nothing was changed.`,
    );
    await mustBeNone(
      queryRunner,
      `
            SELECT count(*) AS n FROM (SELECT 1 FROM plucking_completion_reports
                                        GROUP BY estate_id, report_date HAVING count(*) > 1) d`,
      (n) =>
        `PluckingRecords stopped: ${n} estate day(s) have more than one completion report. Nothing was changed.`,
    );

    await queryRunner.query(
      `CREATE TABLE "plucking_record_revisions" ("id" SERIAL NOT NULL, "record_id" integer NOT NULL, "action" character varying(10) NOT NULL, "old_weight_kg" numeric(8,2), "new_weight_kg" numeric(8,2), "reason" text, "changed_by_user_id" integer NOT NULL, "changed_by_role" character varying(10) NOT NULL, "changed_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "plucking_record_revisions_role_check" CHECK ("changed_by_role" IN ('owner', 'manager')), CONSTRAINT "plucking_record_revisions_action_check" CHECK ("action" IN ('create', 'edit', 'delete')), CONSTRAINT "PK_69cb30b45d6ba66b8b7c81fbb70" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_plucking_revisions_record" ON "plucking_record_revisions"  ("record_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "plucking_report_events" ("id" SERIAL NOT NULL, "report_id" integer NOT NULL, "action" character varying(12) NOT NULL, "by_user_id" integer NOT NULL, "by_role" character varying(10) NOT NULL, "at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "reason" text, "total_weight" numeric(10,2) NOT NULL, "record_count" integer NOT NULL, CONSTRAINT "plucking_report_events_role_check" CHECK ("by_role" IN ('owner', 'manager')), CONSTRAINT "plucking_report_events_action_check" CHECK ("action" IN ('submitted', 'returned', 'resubmitted', 'reviewed')), CONSTRAINT "PK_3c2617da2bc04aea01888fdf879" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_plucking_report_events_report" ON "plucking_report_events"  ("report_id") `,
    );
    await queryRunner.query(
      `ALTER TABLE "estate_employees" ADD "contact_number" character varying(20)`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_completion_reports" ADD "record_count" integer NOT NULL DEFAULT '0'`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_completion_reports" ADD "notes" text`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_completion_reports" ADD "submitted_by_user_id" integer`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_completion_reports" ADD "return_reason" text`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_completion_reports" ADD "returned_at" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_completion_reports" ADD "returned_by_user_id" integer`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_completion_reports" ADD "resubmitted_at" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_completion_reports" ADD "reviewed_at" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_completion_reports" ADD "reviewed_by_user_id" integer`,
    );
    await queryRunner.query(
      `ALTER TABLE "daily_plucking_records" ADD "estate_id" integer`,
    );
    await queryRunner.query(
      `ALTER TABLE "daily_plucking_records" ADD "recorded_by_user_id" integer`,
    );
    // existing rows (traced above): the worker's estate, and the manager who entered them
    await queryRunner.query(`
            UPDATE daily_plucking_records r
               SET estate_id = e.estate_id, recorded_by_user_id = me.user_id
              FROM plucking_employees p, estate_employees e, tea_estate_managers m, estate_employees me
             WHERE p.id = r.employee_id AND e.id = p.employee_id
               AND m.id = r.manager_id AND me.id = m.employee_id`);
    await queryRunner.query(
      `ALTER TABLE "daily_plucking_records" ALTER COLUMN "estate_id" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "daily_plucking_records" ALTER COLUMN "recorded_by_user_id" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "daily_plucking_records" ADD "recorded_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()`,
    );
    await queryRunner.query(
      `ALTER TABLE "daily_plucking_records" ADD "updated_at" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `ALTER TABLE "daily_plucking_records" ADD "deleted_at" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `ALTER TABLE "daily_plucking_records" ADD "completion_report_id" integer`,
    );
    await queryRunner.query(
      `ALTER TABLE "estate_employees" DROP CONSTRAINT "estate_employees_user_id_fkey"`,
    );
    await queryRunner.query(
      `ALTER TABLE "estate_employees" ALTER COLUMN "user_id" DROP NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "estate_employees" ALTER COLUMN "date_of_birth" DROP NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "estate_employees" ALTER COLUMN "nic" DROP NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "daily_plucking_records" DROP CONSTRAINT "daily_plucking_records_manager_id_fkey"`,
    );
    await queryRunner.query(
      `ALTER TABLE "daily_plucking_records" ALTER COLUMN "manager_id" DROP NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_plucking_reports_estate_day" ON "plucking_completion_reports"  ("estate_id", "report_date") `,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_daily_plucking_report" ON "daily_plucking_records"  ("completion_report_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_daily_plucking_estate_date" ON "daily_plucking_records"  ("estate_id", "date") `,
    );
    await queryRunner.query(
      `ALTER TABLE "estate_employees" ADD CONSTRAINT "estate_employees_identity_check" CHECK ("role" = 'plucking_employee' OR ("user_id" IS NOT NULL AND "nic" IS NOT NULL AND "date_of_birth" IS NOT NULL))`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_completion_reports" ADD CONSTRAINT "plucking_completion_reports_return_reason_check" CHECK ("status" <> 'returned' OR "return_reason" IS NOT NULL)`,
    );
    await queryRunner.query(
      `ALTER TABLE "daily_plucking_records" ADD CONSTRAINT "daily_plucking_records_weight_check" CHECK ("weight_kg" > 0 AND "weight_kg" <= 200)`,
    );
    // the two changed CHECKs (TypeORM doesn't see a changed CHECK body, so they are written here)
    await queryRunner.query(
      `ALTER TABLE "plucking_completion_reports" DROP CONSTRAINT "plucking_completion_reports_status_check"`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_completion_reports" ADD CONSTRAINT "plucking_completion_reports_status_check" CHECK ("status" IN ('submitted', 'returned', 'reviewed'))`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP CONSTRAINT "notifications_type_check"`,
    );
    await queryRunner.query(typeCheck([...TYPES_BEFORE, ...PLUCKING_TYPES]));
    await queryRunner.query(
      `ALTER TABLE "estate_employees" ADD CONSTRAINT "estate_employees_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_completion_reports" ADD CONSTRAINT "plucking_completion_reports_submitted_by_fkey" FOREIGN KEY ("submitted_by_user_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_completion_reports" ADD CONSTRAINT "plucking_completion_reports_returned_by_fkey" FOREIGN KEY ("returned_by_user_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_completion_reports" ADD CONSTRAINT "plucking_completion_reports_reviewed_by_fkey" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "daily_plucking_records" ADD CONSTRAINT "daily_plucking_records_manager_id_fkey" FOREIGN KEY ("manager_id") REFERENCES "tea_estate_managers"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "daily_plucking_records" ADD CONSTRAINT "daily_plucking_records_estate_id_fkey" FOREIGN KEY ("estate_id") REFERENCES "estates"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "daily_plucking_records" ADD CONSTRAINT "daily_plucking_records_recorded_by_fkey" FOREIGN KEY ("recorded_by_user_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "daily_plucking_records" ADD CONSTRAINT "daily_plucking_records_report_fkey" FOREIGN KEY ("completion_report_id") REFERENCES "plucking_completion_reports"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_record_revisions" ADD CONSTRAINT "plucking_record_revisions_record_fkey" FOREIGN KEY ("record_id") REFERENCES "daily_plucking_records"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_record_revisions" ADD CONSTRAINT "plucking_record_revisions_user_fkey" FOREIGN KEY ("changed_by_user_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_report_events" ADD CONSTRAINT "plucking_report_events_report_fkey" FOREIGN KEY ("report_id") REFERENCES "plucking_completion_reports"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_report_events" ADD CONSTRAINT "plucking_report_events_user_fkey" FOREIGN KEY ("by_user_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await mustBeNone(
      queryRunner,
      `
            SELECT count(*) AS n FROM estate_employees
             WHERE user_id IS NULL OR nic IS NULL OR date_of_birth IS NULL`,
      (n) =>
        `PluckingRecords down stopped: ${n} plucker(s) have no login, NIC or birth date, which the old schema refuses. Nothing was changed.`,
    );
    await mustBeNone(
      queryRunner,
      `SELECT count(*) AS n FROM daily_plucking_records WHERE manager_id IS NULL`,
      (n) =>
        `PluckingRecords down stopped: ${n} plucking record(s) were entered by an owner (no manager), which the old schema refuses. Nothing was changed.`,
    );
    await mustBeNone(
      queryRunner,
      `SELECT count(*) AS n FROM plucking_completion_reports WHERE status = 'returned'`,
      (n) =>
        `PluckingRecords down stopped: ${n} completion report(s) are returned, which the old schema refuses. Nothing was changed.`,
    );

    await queryRunner.query(
      `DELETE FROM "notifications" WHERE "type" IN (${PLUCKING_TYPES.map((t) => `'${t}'`).join(', ')})`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP CONSTRAINT "notifications_type_check"`,
    );
    await queryRunner.query(typeCheck(TYPES_BEFORE));
    await queryRunner.query(
      `ALTER TABLE "plucking_completion_reports" DROP CONSTRAINT "plucking_completion_reports_status_check"`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_completion_reports" ADD CONSTRAINT "plucking_completion_reports_status_check" CHECK (((status)::text = ANY ((ARRAY['submitted'::character varying, 'reviewed'::character varying])::text[])))`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_report_events" DROP CONSTRAINT "plucking_report_events_user_fkey"`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_report_events" DROP CONSTRAINT "plucking_report_events_report_fkey"`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_record_revisions" DROP CONSTRAINT "plucking_record_revisions_user_fkey"`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_record_revisions" DROP CONSTRAINT "plucking_record_revisions_record_fkey"`,
    );
    await queryRunner.query(
      `ALTER TABLE "daily_plucking_records" DROP CONSTRAINT "daily_plucking_records_report_fkey"`,
    );
    await queryRunner.query(
      `ALTER TABLE "daily_plucking_records" DROP CONSTRAINT "daily_plucking_records_recorded_by_fkey"`,
    );
    await queryRunner.query(
      `ALTER TABLE "daily_plucking_records" DROP CONSTRAINT "daily_plucking_records_estate_id_fkey"`,
    );
    await queryRunner.query(
      `ALTER TABLE "daily_plucking_records" DROP CONSTRAINT "daily_plucking_records_manager_id_fkey"`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_completion_reports" DROP CONSTRAINT "plucking_completion_reports_reviewed_by_fkey"`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_completion_reports" DROP CONSTRAINT "plucking_completion_reports_returned_by_fkey"`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_completion_reports" DROP CONSTRAINT "plucking_completion_reports_submitted_by_fkey"`,
    );
    await queryRunner.query(
      `ALTER TABLE "estate_employees" DROP CONSTRAINT "estate_employees_user_id_fkey"`,
    );
    await queryRunner.query(
      `ALTER TABLE "daily_plucking_records" DROP CONSTRAINT "daily_plucking_records_weight_check"`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_completion_reports" DROP CONSTRAINT "plucking_completion_reports_return_reason_check"`,
    );
    await queryRunner.query(
      `ALTER TABLE "estate_employees" DROP CONSTRAINT "estate_employees_identity_check"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."idx_daily_plucking_estate_date"`,
    );
    await queryRunner.query(`DROP INDEX "public"."idx_daily_plucking_report"`);
    await queryRunner.query(
      `DROP INDEX "public"."uq_plucking_reports_estate_day"`,
    );
    await queryRunner.query(
      `ALTER TABLE "daily_plucking_records" ALTER COLUMN "manager_id" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "daily_plucking_records" ADD CONSTRAINT "daily_plucking_records_manager_id_fkey" FOREIGN KEY ("manager_id") REFERENCES "tea_estate_managers"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "estate_employees" ALTER COLUMN "nic" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "estate_employees" ALTER COLUMN "date_of_birth" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "estate_employees" ALTER COLUMN "user_id" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "estate_employees" ADD CONSTRAINT "estate_employees_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "daily_plucking_records" DROP COLUMN "completion_report_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "daily_plucking_records" DROP COLUMN "deleted_at"`,
    );
    await queryRunner.query(
      `ALTER TABLE "daily_plucking_records" DROP COLUMN "updated_at"`,
    );
    await queryRunner.query(
      `ALTER TABLE "daily_plucking_records" DROP COLUMN "recorded_at"`,
    );
    await queryRunner.query(
      `ALTER TABLE "daily_plucking_records" DROP COLUMN "recorded_by_user_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "daily_plucking_records" DROP COLUMN "estate_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_completion_reports" DROP COLUMN "reviewed_by_user_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_completion_reports" DROP COLUMN "reviewed_at"`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_completion_reports" DROP COLUMN "resubmitted_at"`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_completion_reports" DROP COLUMN "returned_by_user_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_completion_reports" DROP COLUMN "returned_at"`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_completion_reports" DROP COLUMN "return_reason"`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_completion_reports" DROP COLUMN "submitted_by_user_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_completion_reports" DROP COLUMN "notes"`,
    );
    await queryRunner.query(
      `ALTER TABLE "plucking_completion_reports" DROP COLUMN "record_count"`,
    );
    await queryRunner.query(
      `ALTER TABLE "estate_employees" DROP COLUMN "contact_number"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."idx_plucking_report_events_report"`,
    );
    await queryRunner.query(`DROP TABLE "plucking_report_events"`);
    await queryRunner.query(
      `DROP INDEX "public"."idx_plucking_revisions_record"`,
    );
    await queryRunner.query(`DROP TABLE "plucking_record_revisions"`);
  }
}
