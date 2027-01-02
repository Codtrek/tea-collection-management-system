import { ConflictException } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import type {
  EntityManager,
  EntityTarget,
  FindOptionsWhere,
  ObjectLiteral,
} from 'typeorm';

/**
 * The key of the transaction lock taken while a business reference is picked (the next fixed
 * number after SETTLEMENT_ID_LOCK and GRADE_RATE_ID_LOCK in money-locks.ts). It is used in the
 * two-key form with the prefix, so each kind of reference has its own lock.
 */
export const BUSINESS_ID_LOCK = 7_310_003;
/** How many random numbers are tried before giving up with a clear 409. */
export const BUSINESS_ID_TRIES = 50;

/**
 * A free business reference `<prefix>-NNNNN` (five digits, e.g. `EADV-2027-04821`,
 * `EMP-ADV-30917`, `PR-00412`) for a row that the same transaction is about to insert.
 *
 * Two requests at the same moment used to pick the same number now and then: the number came
 * from the clock's last digits plus one random digit. Now the pick and the insert happen under
 * one transaction lock per prefix, so a second request waits for the first to commit, and every
 * candidate is checked against the table (and against `taken`, the ids already picked in this
 * call, e.g. a payroll run's rows). Existing references are never picked again, whatever their
 * format. Call it inside the transaction that saves the row, through that transaction's manager,
 * after any row locks (the lock is held until commit).
 */
export async function freeBusinessId<T extends ObjectLiteral>(
  m: EntityManager,
  entity: EntityTarget<T>,
  prefix: string,
  opts: { taken?: Set<string>; pick?: () => number } = {},
): Promise<string> {
  await m.query('SELECT pg_advisory_xact_lock($1, hashtext($2))', [
    BUSINESS_ID_LOCK,
    prefix,
  ]);
  const repo = m.getRepository(entity);
  const pick = opts.pick ?? (() => randomInt(0, 100_000));
  for (let i = 0; i < BUSINESS_ID_TRIES; i++) {
    const id = `${prefix}-${String(pick()).padStart(5, '0')}`;
    if (opts.taken?.has(id)) continue;
    const used = await repo.findOne({
      where: { id } as unknown as FindOptionsWhere<T>,
    });
    if (used) continue;
    opts.taken?.add(id);
    return id;
  }
  throw new ConflictException(
    'Couldn’t pick a free reference number. Try again.',
  );
}
