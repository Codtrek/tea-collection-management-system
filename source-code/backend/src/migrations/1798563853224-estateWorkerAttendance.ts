import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `estate_worker_attendance`: whether an estate's worker was present on a day. One row per worker
 * per day; no row means the day isn't marked. Separate from `employee_attendance`, which holds the
 * factory's own staff and feeds payroll.
 *
 * Down drops the table with any attendance saved in it.
 */
export class EstateWorkerAttendance1798563853224 implements MigrationInterface {
  name = 'EstateWorkerAttendance1798563853224';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "estate_worker_attendance" ("id" SERIAL NOT NULL, "worker_id" integer NOT NULL, "estate_id" integer NOT NULL, "date" date NOT NULL, "present" boolean NOT NULL, "marked_by_user_id" integer NOT NULL, "marked_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_e4beebe8bbfd99006f1081b70ae" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_estate_worker_attendance_worker_day" ON "estate_worker_attendance"  ("worker_id", "date") `,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_estate_worker_attendance_estate_date" ON "estate_worker_attendance"  ("estate_id", "date") `,
    );
    await queryRunner.query(
      `ALTER TABLE "estate_worker_attendance" ADD CONSTRAINT "estate_worker_attendance_worker_id_fkey" FOREIGN KEY ("worker_id") REFERENCES "plucking_employees"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "estate_worker_attendance" ADD CONSTRAINT "estate_worker_attendance_estate_id_fkey" FOREIGN KEY ("estate_id") REFERENCES "estates"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "estate_worker_attendance" ADD CONSTRAINT "estate_worker_attendance_marked_by_fkey" FOREIGN KEY ("marked_by_user_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // its indexes and foreign keys go with it
    await queryRunner.query(`DROP TABLE "estate_worker_attendance"`);
  }
}
