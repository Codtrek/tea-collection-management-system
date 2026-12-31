import type { FertilizerRequestEntity } from './fertilizer-request.entity';

/**
 * The estate's own approval step (#222). An estate manager's request (`requested_by` set) waits
 * for the estate owner (`owner_status` 'pending') before the factory may see it; the owner
 * approves it ('approved') or rejects it ('rejected', with a reason). Requests the owner made, and
 * everything the portal logged, have no `requested_by` and go straight to the factory.
 */
type StepFields = Pick<FertilizerRequestEntity, 'requestedBy' | 'ownerStatus'>;

/** Still waiting for its owner: the factory doesn't see it yet. */
export function waitingForOwner(r: StepFields): boolean {
  return (r.requestedBy ?? null) !== null && r.ownerStatus === 'pending';
}

/** Rejected by its owner: it never reached the factory. */
export function rejectedByOwner(r: StepFields): boolean {
  return (r.requestedBy ?? null) !== null && r.ownerStatus === 'rejected';
}

/**
 * THE rule for every factory-side list, count, figure and lookup: a request the factory may see.
 * A manager's request only once its owner has approved it.
 */
export function factorySees(r: StepFields): boolean {
  return (r.requestedBy ?? null) === null || r.ownerStatus === 'approved';
}

/** The same rule in SQL, for raw queries; `alias` is the fertilizer_requests alias. */
export const factorySeesSql = (alias: string): string =>
  `(${alias}.requested_by IS NULL OR ${alias}.owner_status = 'approved')`;
