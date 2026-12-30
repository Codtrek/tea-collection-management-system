import { Logger } from '@nestjs/common';
import { In, type EntityManager } from 'typeorm';
import { AuditLogEntity } from '../audit/audit-log.entity';
import type { AuditService } from '../audit/audit.service';
import { NotificationEntity } from '../dispatch/notification.entity';
import { EstateOwnerEntity } from '../estates/estate-owner.entity';
import { EstateEntity } from '../estates/estate.entity';
import { toFactoryManagers } from '../inbox/portal-inbox';
import type { CollectionRecordEntity } from './collection-record.entity';
import type { Actor } from './collections.service';
import {
  AUDIT_MODULE_OF,
  COMPLAINT_ACTIONS,
  STEP_ACTIONS,
  UNRESOLVED,
  complaintCode,
  complaintHref,
  kindOf,
} from './complaint-map';
import { ComplaintEntity } from './complaint.entity';

/**
 * Complaint steps that run inside another step's transaction (grading's, or the complaint
 * service's own), on its EntityManager.
 */

const logger = new Logger('Complaints');

/** The delivery's complaint that is still open or acknowledged, if any. */
export function unresolvedComplaint(
  m: EntityManager,
  deliveryId: string,
): Promise<ComplaintEntity | null> {
  return m.getRepository(ComplaintEntity).findOne({
    where: {
      collectionRecordId: deliveryId,
      type: 'weight_mismatch',
      status: In(UNRESOLVED),
    },
  });
}

/** The request's complaint that is still open or acknowledged, if any. */
export function unresolvedFertilizerComplaint(
  m: EntityManager,
  requestId: number,
): Promise<ComplaintEntity | null> {
  return m.getRepository(ComplaintEntity).findOne({
    where: {
      fertilizerRequestId: requestId,
      type: 'fertilizer_quality',
      status: In(UNRESOLVED),
    },
  });
}

/** True when a person raised it from the portal (its "raised" audit row says so). */
export async function raisedByPerson(
  m: EntityManager,
  complaintId: number,
): Promise<boolean> {
  const row = await m.getRepository(AuditLogEntity).findOne({
    where: {
      recordHref: complaintHref(complaintId),
      action: COMPLAINT_ACTIONS.raisedByPerson,
    },
  });
  return row !== null;
}

/**
 * The Managers of the delivery's factory get one inbox item for a new complaint. In grading's
 * transaction it runs in a savepoint: an inbox item that can't be written never undoes a grading.
 */
export async function tellManagers(
  m: EntityManager,
  actor: Actor,
  complaint: ComplaintEntity,
  record: CollectionRecordEntity,
  opts: { failSafe: boolean },
): Promise<void> {
  const code = complaintCode(complaint.id);
  await tellManagersAbout(
    m,
    { sub: actor.sub, factoryId: record.factoryId ?? actor.factoryId },
    complaint,
    {
      title: `New weight complaint ${code}`,
      body: `${record.estateName}, delivery ${record.id} (${record.collectionDate}): ${complaint.description ?? ''}`,
    },
    opts,
  );
}

/**
 * The Managers of a factory get one inbox item for a new complaint of any kind (not the person who
 * raised it). With `failSafe`, it runs in a savepoint and a failure is only logged.
 */
export async function tellManagersAbout(
  m: EntityManager,
  who: { sub?: number | null; factoryId?: number | null },
  complaint: ComplaintEntity,
  text: { title: string; body: string },
  opts: { failSafe: boolean },
): Promise<void> {
  const factoryId = who.factoryId;
  if (factoryId === undefined || factoryId === null) return;
  const code = complaintCode(complaint.id);
  const send = (tx: EntityManager) =>
    toFactoryManagers(
      tx,
      { sub: who.sub ?? undefined, factoryId },
      {
        type: 'complaint',
        title: text.title,
        body: text.body.slice(0, 500),
        refType: 'complaint',
        refKey: code,
      },
    );
  if (!opts.failSafe) {
    await send(m);
    return;
  }
  try {
    await m.transaction(send);
  } catch (err) {
    logger.error(
      `Could not tell the Managers about ${code}: ${(err as Error).message}`,
    );
  }
}

/** What the owner's notice is about, in their words. */
export interface OwnerNoticeSubject {
  estateId: number | null;
  /** 'delivery' notices say "weight query", 'fertilizer' ones "fertilizer complaint" */
  kind: 'weight' | 'fertilizer';
  /** e.g. "your delivery of 2026-10-31 (DEMO-00382)" or "Urea Fertilizer (FR-2026-0014)" */
  what: string;
}

/** The owner's login for an estate, if the estate and its owner exist. */
async function ownerUserOf(
  m: EntityManager,
  estateId: number | null,
): Promise<{ estateId: number; userId: number } | null> {
  if (estateId === null) return null;
  const estate = await m
    .getRepository(EstateEntity)
    .findOne({ where: { id: estateId } });
  const owner = estate
    ? await m
        .getRepository(EstateOwnerEntity)
        .findOne({ where: { id: estate.ownerId } })
    : null;
  return estate && owner ? { estateId: estate.id, userId: owner.userId } : null;
}

const NOTICE_TEXT = {
  weight: {
    acknowledged: (what: string) => ({
      title: 'Weight query acknowledged',
      body: `The factory is looking into the weight query on ${what}.`,
    }),
    resolved: (what: string) => ({
      title: 'Weight query resolved',
      body: `The factory has resolved the weight query on ${what}.`,
    }),
  },
  fertilizer: {
    acknowledged: (what: string) => ({
      title: 'Fertilizer complaint acknowledged',
      body: `The factory is looking into your complaint about ${what}.`,
    }),
    resolved: (what: string) => ({
      title: 'Fertilizer complaint resolved',
      body: `The factory has resolved your complaint about ${what}.`,
    }),
  },
} as const;

/** An acknowledgement this close before the same person's resolve is not told on its own. */
export const ACK_MERGE_MS = 60_000;

/**
 * The estate owner's notice for one step (acknowledged or resolved), in the step's transaction, so
 * it exists exactly when the step does. It has no factory: it is the owner app's row, never a
 * portal inbox row (the inbox and its clean-up read only rows with a factory). The dedupe key makes
 * a second write for the same step impossible.
 *
 * One notice per step, except: when the same person resolves within a minute of acknowledging, the
 * acknowledgement notice is taken back if the owner hasn't read it, so only "resolved" is left.
 */
export async function tellOwner(
  m: EntityManager,
  complaint: ComplaintEntity,
  step: 'acknowledged' | 'resolved',
  subject: OwnerNoticeSubject,
  actor: { sub?: number | null },
  now: Date = new Date(),
): Promise<boolean> {
  const owner = await ownerUserOf(m, subject.estateId);
  if (!owner) return false;
  const repo = m.getRepository(NotificationEntity);
  if (step === 'resolved') await takeBackQuickAck(m, complaint, actor, now);
  const dedupeKey = `complaint-${step}:${complaint.id}`;
  if (await repo.findOne({ where: { dedupeKey } })) return false;
  const text = NOTICE_TEXT[subject.kind][step](subject.what);
  await repo.save(
    repo.create({
      userId: owner.userId,
      factoryId: null,
      type: 'complaint',
      title: text.title,
      body: text.body,
      isRead: false,
      readAt: null,
      referenceType: 'complaint',
      referenceId: complaint.id,
      referenceKey: complaintCode(complaint.id),
      dedupeKey,
    }),
  );
  return true;
}

/** Removes the unread "acknowledged" notice when the same person acknowledged under a minute ago. */
async function takeBackQuickAck(
  m: EntityManager,
  complaint: ComplaintEntity,
  actor: { sub?: number | null },
  now: Date,
): Promise<void> {
  if (actor.sub === undefined || actor.sub === null) return;
  const repo = m.getRepository(NotificationEntity);
  const notice = await repo.findOne({
    where: { dedupeKey: `complaint-acknowledged:${complaint.id}` },
  });
  if (!notice || notice.isRead || notice.readAt) return;
  const acks = await m.getRepository(AuditLogEntity).find({
    where: {
      recordHref: complaintHref(complaint.id),
      action: STEP_ACTIONS[kindOf(complaint.type)].acknowledged,
    },
  });
  const quick = acks.some(
    (a) =>
      a.userId === actor.sub &&
      now.getTime() - new Date(a.createdAt).getTime() < ACK_MERGE_MS,
  );
  if (quick) await repo.remove(notice);
}

/**
 * The audit row of a step; inside the step's transaction, fail-closed. `module` follows the kind
 * (Collection or Fertilizer). `factoryId` is given for an estate owner's step, who has no factory:
 * the row belongs to the complaint's factory.
 */
export function auditStep(
  audit: Pick<AuditService, 'recordOrThrow'>,
  m: EntityManager,
  actor: Pick<Actor, 'name' | 'role' | 'sub'>,
  complaintId: number,
  action: string,
  extra: {
    details?: string;
    reason?: string;
    kind?: 'weight' | 'fertilizer';
    factoryId?: number;
  } = {},
): Promise<void> {
  const { kind = 'weight', factoryId, ...rest } = extra;
  return audit.recordOrThrow(
    { name: actor.name, role: actor.role, sub: actor.sub },
    {
      action,
      module: AUDIT_MODULE_OF[kind],
      record: complaintCode(complaintId),
      recordHref: complaintHref(complaintId),
      ...rest,
      ...(factoryId !== undefined ? { factoryId } : {}),
    },
    m,
  );
}
