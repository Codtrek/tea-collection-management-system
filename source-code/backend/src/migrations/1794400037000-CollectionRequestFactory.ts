import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Multi-Factory-Addendum §4: a collection request names the factory that collects it.
 *
 * `factory_id` stays nullable: requests made before this migration whose estate has no factory
 * (none should exist: requests already need an approved link) keep NULL rather than a guess.
 *
 * Backfill, in order:
 * 1. the estate's single approved link (an estate supplies one factory until per-factory records
 *    are built, so there is never more than one);
 * 2. otherwise its suspended link (an estate deactivated after asking for collection);
 * 3. otherwise the factory that owns the estate's route.
 *
 * Idempotent: a re-run only fills rows that are still NULL.
 */
export class CollectionRequestFactory1794400037000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
ALTER TABLE tea_collection_requests ADD COLUMN IF NOT EXISTS factory_id INTEGER;
ALTER TABLE tea_collection_requests DROP CONSTRAINT IF EXISTS fk_collection_requests_factory;
ALTER TABLE tea_collection_requests
  ADD CONSTRAINT fk_collection_requests_factory
  FOREIGN KEY (factory_id) REFERENCES factories(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS idx_collection_requests_factory_created
  ON tea_collection_requests (factory_id, created_at);
`);
    await queryRunner.query(`
UPDATE tea_collection_requests r
   SET factory_id = (
         SELECT m.factory_id
           FROM estate_factory_memberships m
          WHERE m.estate_id = r.estate_id
            AND m.status IN ('approved', 'suspended')
          ORDER BY (m.status = 'approved') DESC, m.decided_at DESC NULLS LAST, m.id DESC
          LIMIT 1
       )
 WHERE r.factory_id IS NULL;
`);
    await queryRunner.query(`
UPDATE tea_collection_requests r
   SET factory_id = rt.factory_id
  FROM estates e
  JOIN routes rt ON rt.id = e.route_id
 WHERE e.id = r.estate_id
   AND r.factory_id IS NULL;
`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
DROP INDEX IF EXISTS idx_collection_requests_factory_created;
ALTER TABLE tea_collection_requests DROP CONSTRAINT IF EXISTS fk_collection_requests_factory;
ALTER TABLE tea_collection_requests DROP COLUMN IF EXISTS factory_id;
`);
  }
}
