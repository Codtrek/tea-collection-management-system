import type { AuditModuleName, PublicAuditEntry } from '../audit/audit-map';
import type { EvidencePhoto } from './collection-map';
import type { ComplaintEntity } from './complaint.entity';

/**
 * Complaints (#208) — the pure part: ids, the history read from the audit log, and who may
 * resolve. Two kinds: weight complaints on a delivery (Collections permissions) and fertilizer
 * complaints on a delivered request (Fertilizer permissions). A complaint's history is its audit
 * rows (`recordHref` = its page), so nothing here needs a column the `complaints` table doesn't have.
 */

export type ComplaintStatus = ComplaintEntity['status'];

export type ComplaintKind = 'weight' | 'fertilizer';

export const kindOf = (type: ComplaintEntity['type']): ComplaintKind =>
  type === 'fertilizer_quality' ? 'fertilizer' : 'weight';

export const TYPE_OF: Record<ComplaintKind, ComplaintEntity['type']> = {
  weight: 'weight_mismatch',
  fertilizer: 'fertilizer_quality',
};

/** The permission module of each kind: view reads, edit acknowledges, approve resolves. */
export const MODULE_OF: Record<ComplaintKind, 'collection' | 'fertilizer'> = {
  weight: 'collection',
  fertilizer: 'fertilizer',
};

/** Open work: not resolved yet. */
export const UNRESOLVED: ComplaintStatus[] = ['open', 'acknowledged'];

/** The audit actions of a complaint's history (module 'Collection'). */
export const COMPLAINT_ACTIONS = {
  raisedBySystem: 'Weight complaint raised by grading',
  raisedByPerson: 'Raised a weight complaint',
  acknowledged: 'Acknowledged a weight complaint',
  resolved: 'Resolved a weight complaint',
  closedByRegrade: 'Weight complaint closed by regrading',
} as const;

/** The audit actions of a fertilizer complaint (module 'Fertilizer'); only an owner raises one. */
export const FERTILIZER_COMPLAINT_ACTIONS = {
  raisedByPerson: 'Raised a fertilizer complaint',
  acknowledged: 'Acknowledged a fertilizer complaint',
  resolved: 'Resolved a fertilizer complaint',
} as const;

/** The step actions of a kind, for the steps every kind has. */
export const STEP_ACTIONS: Record<
  ComplaintKind,
  { raisedByPerson: string; acknowledged: string; resolved: string }
> = {
  weight: COMPLAINT_ACTIONS,
  fertilizer: FERTILIZER_COMPLAINT_ACTIONS,
};

/** The audit module of a kind's steps. */
export const AUDIT_MODULE_OF: Record<ComplaintKind, AuditModuleName> = {
  weight: 'Collection',
  fertilizer: 'Fertilizer',
};

/** "Raised by a person" actions of both kinds. */
export const RAISED_BY_PERSON_ACTIONS = [
  COMPLAINT_ACTIONS.raisedByPerson,
  FERTILIZER_COMPLAINT_ACTIONS.raisedByPerson,
];

/**
 * The audit actions on a fertilizer request that make someone unable to resolve its complaint:
 * approving it (as the Officer or the Factory Manager) and handing the stock to the agent.
 */
export const FERTILIZER_APPROVER_ACTIONS = [
  'Approved fertilizer request',
  'Partially approved fertilizer request',
  'Manager approved fertilizer request',
];
export const FERTILIZER_HANDOVER_ACTIONS = ['Recorded fertilizer handover'];

/**
 * The audit actions on a delivery that make someone its grader: they can't resolve its
 * complaint. Approving or rejecting a correction someone else asked for doesn't count.
 */
export const GRADER_ACTIONS = [
  'Graded collection record',
  'Edited grading (open window)',
  'Finalized grading',
  'Requested grading correction',
];

export const complaintCode = (id: number): string => `C-${id}`;

/** `C-12` or `12` → 12; anything else → null (answered as 404). */
export function parseComplaintId(raw: string): number | null {
  const m = /^(?:C-)?(\d{1,9})$/i.exec(raw.trim());
  return m ? Number(m[1]) : null;
}

export const complaintHref = (id: number): string =>
  `/collections/complaints/${complaintCode(id)}`;

export interface ComplaintHistoryEntry {
  at: string;
  kind:
    | 'raised-system'
    | 'raised-person'
    | 'acknowledged'
    | 'resolved'
    | 'closed-regrade';
  /** who acted; for a complaint raised by grading, the person whose grading raised it */
  by: string;
  role: string;
  /** the resolve note */
  note: string | null;
}

const KIND_OF: Record<string, ComplaintHistoryEntry['kind']> = {
  [COMPLAINT_ACTIONS.raisedBySystem]: 'raised-system',
  [COMPLAINT_ACTIONS.raisedByPerson]: 'raised-person',
  [COMPLAINT_ACTIONS.acknowledged]: 'acknowledged',
  [COMPLAINT_ACTIONS.resolved]: 'resolved',
  [COMPLAINT_ACTIONS.closedByRegrade]: 'closed-regrade',
  [FERTILIZER_COMPLAINT_ACTIONS.raisedByPerson]: 'raised-person',
  [FERTILIZER_COMPLAINT_ACTIONS.acknowledged]: 'acknowledged',
  [FERTILIZER_COMPLAINT_ACTIONS.resolved]: 'resolved',
};

/**
 * Oldest first. A complaint raised before its steps were audited has no "raised" row: it was
 * raised by grading (the only way then), so that entry is rebuilt from the row itself.
 */
export function buildHistory(
  complaint: Pick<ComplaintEntity, 'createdAt'>,
  raisedByName: string,
  entries: PublicAuditEntry[],
): ComplaintHistoryEntry[] {
  const steps = entries
    .filter((e) => KIND_OF[e.action] !== undefined)
    .map(
      (e): ComplaintHistoryEntry => ({
        at: e.timestamp,
        kind: KIND_OF[e.action],
        by: e.user,
        role: e.role,
        // what was raised is the complaint's own description, shown above the history
        note: KIND_OF[e.action].startsWith('raised')
          ? null
          : (e.reason ?? null),
      }),
    )
    .sort((a, b) => a.at.localeCompare(b.at));
  if (!steps.some((s) => s.kind.startsWith('raised'))) {
    steps.unshift({
      at: complaint.createdAt.toISOString(),
      kind: 'raised-system',
      by: raisedByName,
      role: '',
      note: null,
    });
  }
  return steps;
}

export function raisedBy(
  history: ComplaintHistoryEntry[],
): 'system' | 'person' {
  return history.some((h) => h.kind === 'raised-person') ? 'person' : 'system';
}

export interface CanResolve {
  allowed: boolean;
  /** why not, in words for the page; null when allowed */
  reason: string | null;
  /** the people of this factory who can resolve it (names) */
  who: string[];
}

/**
 * Who may resolve: Collections approve, and never the person who graded the delivery or
 * raised the complaint (even with approve). Edit can raise and acknowledge only.
 */
export function canResolve(input: {
  status: ComplaintStatus;
  actorId: number | null | undefined;
  actorCanApprove: boolean;
  graderIds: Set<number>;
  raisedById: number;
  raisedBy: 'system' | 'person';
  /** holders of Collections approve in the factory: id → name */
  holders: Map<number, string>;
}): CanResolve {
  const blocked = new Set(input.graderIds);
  blocked.add(input.raisedById);
  const who = [...input.holders]
    .filter(([id]) => !blocked.has(id))
    .map(([, name]) => name)
    .sort((a, b) => a.localeCompare(b));
  const no = (reason: string): CanResolve => ({ allowed: false, reason, who });
  if (input.status === 'resolved') return no('This complaint is resolved.');
  if (!input.actorCanApprove)
    return no('Resolving needs Collections approve permission.');
  const me = input.actorId ?? -1;
  if (input.graderIds.has(me))
    return no('You graded this delivery, so someone else must resolve it.');
  if (me === input.raisedById)
    return no(
      input.raisedBy === 'person'
        ? 'You raised this complaint, so someone else must resolve it.'
        : 'Your grading raised this complaint, so someone else must resolve it.',
    );
  return { allowed: true, reason: null, who };
}

/**
 * Who may resolve a fertilizer complaint: Fertilizer approve, and never a person who approved the
 * request, handed its stock to the agent, or delivered it (even with approve).
 */
export function canResolveFertilizer(input: {
  status: ComplaintStatus;
  actorId: number | null | undefined;
  actorCanApprove: boolean;
  approverIds: Set<number>;
  handoverIds: Set<number>;
  agentIds: Set<number>;
  /** holders of Fertilizer approve in the factory: id → name */
  holders: Map<number, string>;
}): CanResolve {
  const blocked = new Set([
    ...input.approverIds,
    ...input.handoverIds,
    ...input.agentIds,
  ]);
  const who = [...input.holders]
    .filter(([id]) => !blocked.has(id))
    .map(([, name]) => name)
    .sort((a, b) => a.localeCompare(b));
  const no = (reason: string): CanResolve => ({ allowed: false, reason, who });
  if (input.status === 'resolved') return no('This complaint is resolved.');
  if (!input.actorCanApprove)
    return no('Resolving needs Fertilizer approve permission.');
  const me = input.actorId ?? -1;
  if (input.approverIds.has(me))
    return no('You approved this request, so someone else must resolve it.');
  if (input.handoverIds.has(me))
    return no(
      'You handed this fertilizer to the agent, so someone else must resolve it.',
    );
  if (input.agentIds.has(me))
    return no(
      'You delivered this fertilizer, so someone else must resolve it.',
    );
  return { allowed: true, reason: null, who };
}

/** One row of the Complaints list: a weight complaint. */
export interface WeightComplaintRow {
  kind: 'weight';
  id: string;
  status: ComplaintStatus;
  raisedAt: string;
  raisedBy: 'system' | 'person';
  raisedByName: string;
  delivery: {
    id: string;
    date: string;
    estateId: number | null;
    estateName: string;
  };
  estateKg: number;
  factoryKg: number;
  /** factory − estate, kg */
  diffKg: number;
  /** |factory − estate| ÷ estate, in %; null when there is no estate weight */
  diffPct: number | null;
  description: string | null;
}

/** One row of the Complaints list: a fertilizer complaint (always raised by the estate owner). */
export interface FertilizerComplaintRow {
  kind: 'fertilizer';
  id: string;
  status: ComplaintStatus;
  raisedAt: string;
  raisedBy: 'person';
  raisedByName: string;
  estate: { id: number; name: string };
  request: {
    /** 'FR-2026-0012' */
    id: string;
    item: string;
    deliveredKg: number;
    /** the factory date of the last delivered part; null if none is recorded */
    deliveredOn: string | null;
  };
  description: string | null;
}

export type PublicComplaintRow = WeightComplaintRow | FertilizerComplaintRow;

export interface PublicWeightComplaint extends WeightComplaintRow {
  tolerancePct: number;
  overTolerance: boolean;
  photos: EvidencePhoto[];
  delivery: WeightComplaintRow['delivery'] & {
    status: string;
    graded: boolean;
  };
  history: ComplaintHistoryEntry[];
  canAcknowledge: boolean;
  canResolve: CanResolve;
}

/** One delivery attempt of a fertilizer request, as the complaint page shows it. */
export interface FertilizerComplaintPart {
  attemptNo: number;
  scheduledDate: string;
  outcome: 'delivered' | 'partial' | 'failed' | null;
  deliveredKg: number | null;
  /** when the agent's outcome reached the server (ISO), or the device time if it has none */
  recordedAt: string | null;
  agentName: string | null;
  handoverBy: string | null;
  handoverAt: string | null;
  handoverKg: number | null;
  /** the owner's confirmation on the agent's phone */
  ownerName: string | null;
  ownerConfirmedAt: string | null;
}

export interface PublicFertilizerComplaint extends FertilizerComplaintRow {
  request: FertilizerComplaintRow['request'] & {
    status: string;
    quantityKg: number;
    approvedKg: number | null;
    ratePerKg: number | null;
    /** Σ the request's charges, Rs */
    chargedRs: number;
    paymentMethod: string;
  };
  /** the delivered part the complaint is about: the last one (the table keeps no part) */
  part: FertilizerComplaintPart | null;
  parts: FertilizerComplaintPart[];
  history: ComplaintHistoryEntry[];
  canAcknowledge: boolean;
  canResolve: CanResolve;
}

export type PublicComplaint = PublicWeightComplaint | PublicFertilizerComplaint;

/** Weights of a delivery, rounded for the page. */
export function weightGap(
  estateKg: number,
  factoryKg: number,
): { diffKg: number; diffPct: number | null } {
  const diffKg = Math.round((factoryKg - estateKg) * 100) / 100;
  const diffPct =
    estateKg > 0
      ? Math.round((Math.abs(factoryKg - estateKg) / estateKg) * 1000) / 10
      : null;
  return { diffKg, diffPct };
}
