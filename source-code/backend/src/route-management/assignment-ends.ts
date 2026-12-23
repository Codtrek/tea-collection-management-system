/**
 * How an agent's primary assignment ended, read from where the reason already lives — never
 * stored a second time (Routes-Addendum §8):
 *
 *  - removed (Remove agent, archive): the reason is only on the "Unassigned route agent" audit
 *    entry, which lists the assignments it ended in `before.assignmentIds`;
 *  - replaced: the reason is on the replacement's own row — the next primary of the route,
 *    starting the day after this one ended (or, for one cancelled before it ran, on or before
 *    the day it would have started).
 *
 * Neither: the agent stopped being an agent (deactivated, role changed) — no reason is asked
 * for there, so there is nothing to show.
 */
import type { RouteAssignmentEntity } from '../dispatch/route-assignment.entity';

export const UNASSIGNED_ACTION = 'Unassigned route agent';

export type AssignmentEnd =
  | { kind: 'replaced'; agentName: string; reason: string | null }
  | { kind: 'removed'; reason: string | null };

/** An "Unassigned route agent" audit entry: the assignments it ended and why. */
export interface Removal {
  assignmentIds: number[];
  reason: string | null;
}

type Row = Pick<
  RouteAssignmentEntity,
  | 'id'
  | 'routeId'
  | 'agentId'
  | 'type'
  | 'status'
  | 'validFrom'
  | 'validTo'
  | 'reason'
>;

const nextDay = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

/** The audit entry's `before`, read defensively (jsonb written by `endPrimary`). */
export function removalOf(entry: {
  before?: Record<string, unknown> | null;
  reason?: string | null;
}): Removal {
  const ids = entry.before?.assignmentIds;
  return {
    assignmentIds: Array.isArray(ids)
      ? ids.filter((x): x is number => typeof x === 'number')
      : [],
    reason: entry.reason ?? null,
  };
}

/**
 * `row` is one of the agent's assignments; `routeRows` are every assignment of its route (any
 * agent); `nameOf` gives an agent's name.
 */
export function howEnded(
  row: Row,
  routeRows: Row[],
  removals: Removal[],
  nameOf: (agentId: number) => string,
): AssignmentEnd | null {
  if (row.type !== 'PERMANENT') return null;
  const ended =
    row.status === 'CANCELLED' ||
    (row.status === 'ACTIVE' && row.validTo !== null);
  if (!ended) return null;

  const removal = removals.find((r) => r.assignmentIds.includes(row.id));
  if (removal) return { kind: 'removed', reason: removal.reason };

  const successor = routeRows
    .filter(
      (s) =>
        s.routeId === row.routeId &&
        s.type === 'PERMANENT' &&
        s.agentId !== row.agentId &&
        s.id > row.id &&
        (s.status === 'ACTIVE' || s.status === 'CANCELLED') &&
        (row.validTo !== null
          ? s.validFrom === nextDay(row.validTo)
          : s.validFrom <= row.validFrom),
    )
    .sort((a, b) => a.id - b.id)[0];
  if (!successor) return null;
  return {
    kind: 'replaced',
    agentName: nameOf(successor.agentId),
    reason: successor.reason,
  };
}
