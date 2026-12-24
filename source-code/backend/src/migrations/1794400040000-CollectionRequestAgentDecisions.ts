import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CollectionRequestAgentDecisions1794400040000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE tea_collection_request_assignments
        DROP CONSTRAINT chk_request_assignments_status,
        ALTER COLUMN accepted_at DROP DEFAULT,
        ALTER COLUMN accepted_at DROP NOT NULL,
        ADD COLUMN rejected_at TIMESTAMPTZ;
    `);

    await queryRunner.query(`
      ALTER TABLE tea_collection_request_assignments
        ADD CONSTRAINT chk_request_assignments_status
          CHECK ("status" IN ('rejected', 'accepted', 'collected', 'delivered', 'cancelled')),
        ADD CONSTRAINT chk_assignment_accepted_data
          CHECK (
            "status" NOT IN ('accepted', 'collected', 'delivered')
            OR "accepted_at" IS NOT NULL
          ),
        ADD CONSTRAINT chk_assignment_rejected_data
          CHECK (
            ("status" = 'rejected') = ("rejected_at" IS NOT NULL)
            AND ("status" <> 'rejected' OR "accepted_at" IS NULL)
          );
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_request_rejection_by_agent
      ON tea_collection_request_assignments (request_id, agent_id)
      WHERE "status" = 'rejected';
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const result = (await queryRunner.query(`
      SELECT EXISTS (
        SELECT 1
        FROM tea_collection_request_assignments
        WHERE "status" = 'rejected'
      ) AS has_rejections;
    `)) as { has_rejections: boolean }[];

    if (result[0]?.has_rejections) {
      throw new Error(
        'Cannot revert collection-request agent decisions while rejection records exist.',
      );
    }

    await queryRunner.query(`
      DROP INDEX uq_request_rejection_by_agent;

      ALTER TABLE tea_collection_request_assignments
        DROP CONSTRAINT chk_assignment_accepted_data,
        DROP CONSTRAINT chk_assignment_rejected_data,
        DROP CONSTRAINT chk_request_assignments_status,
        DROP COLUMN rejected_at,
        ALTER COLUMN accepted_at SET DEFAULT NOW(),
        ALTER COLUMN accepted_at SET NOT NULL,
        ADD CONSTRAINT chk_request_assignments_status
          CHECK ("status" IN ('accepted', 'collected', 'delivered', 'cancelled'));
    `);
  }
}
