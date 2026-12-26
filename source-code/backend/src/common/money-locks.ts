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
