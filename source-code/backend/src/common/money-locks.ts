import type { EntityManager } from 'typeorm';
import { EmployeeEntity } from '../employees/employee.entity';
import { EstateEntity } from '../estates/estate.entity';

/**
 * One fixed lock order for every money action, so two actions that touch the same rows wait
 * for each other instead of deadlocking:
 * 1. the person: the employee row (salary side) or the estate row (estate side);
 * 2. the action's own row: the advance, reschedule, payroll rows, settlement rows or request;
 * 3. stock: fertilizer batches (fertilizer-stock-ledger.service.ts).
 *
 * Settlement prepare takes `lockSettlementIds` before all of these (new `SET-` numbers are
 * shared by every factory). Each step reads its rows with the caller's factory where the row
 * has one, so another factory's advance, payroll row or settlement is 404 under the lock.
 *
 * `lockPeople` takes step 1, in ascending id order, so every caller takes it the same way.
 * Call it first inside the transaction, through that transaction's manager. Each row is locked
 * with its own `SELECT … FOR UPDATE` (no relations: FOR UPDATE can't cover an outer join).
 */
export async function lockPeople(
  m: EntityManager,
  ids: { employeeIds?: number[]; estateIds?: number[] },
): Promise<void> {
  const ascending = (xs: number[] = []) =>
    [...new Set(xs)].sort((a, b) => a - b);
  for (const id of ascending(ids.employeeIds)) {
    await m.getRepository(EmployeeEntity).findOne({
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
  }
  for (const id of ascending(ids.estateIds)) {
    await m.getRepository(EstateEntity).findOne({
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
  }
}

/** Any fixed number: the key of the transaction lock that settlement-id numbering takes. */
export const SETTLEMENT_ID_LOCK = 7_310_001;
/** The same for `GR-` grade-rate ids, which every factory's versions share (M2). */
export const GRADE_RATE_ID_LOCK = 7_310_002;

/**
 * `GR-<year>-<n>` ids are one numbering for every factory: one new version at a time picks the
 * next number. Take it first inside the transaction that saves the version.
 */
export async function lockGradeRateIds(m: EntityManager): Promise<void> {
  await m.query('SELECT pg_advisory_xact_lock($1)', [GRADE_RATE_ID_LOCK]);
}

/**
 * Settlement ids (`SET-YYYY-MM-NNN`) are numbered across every factory, so two factories
 * preparing the same month must not pick the same next number. A transaction-scoped advisory
 * lock lets one prepare at a time choose new numbers; it is released at commit or rollback.
 * Take it first inside the prepare transaction, before any row lock.
 */
export async function lockSettlementIds(m: EntityManager): Promise<void> {
  await m.query('SELECT pg_advisory_xact_lock($1)', [SETTLEMENT_ID_LOCK]);
}
