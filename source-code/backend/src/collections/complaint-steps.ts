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
  COMPLAINT_ACTIONS,
  UNRESOLVED,
  complaintCode,
  complaintHref,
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
  const factoryId = record.factoryId ?? actor.factoryId;
  if (factoryId === undefined || factoryId === null) return;
  const code = complaintCode(complaint.id);
  const send = (tx: EntityManager) =>
    toFactoryManagers(
      tx,
      { sub: actor.sub, factoryId },
      {
        type: 'complaint',
        title: `New weight complaint ${code}`,
        body: `${record.estateName}, delivery ${record.id} (${record.collectionDate}): ${complaint.description ?? ''}`.slice(
          0,
          500,
        ),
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

/**
 * The estate owner's notice that the complaint was resolved, in the resolve transaction, so it
 * exists exactly when the complaint is resolved. It has no factory: it is the owner app's row,
 * never a portal inbox row (the inbox and its clean-up read only rows with a factory). The
 * dedupe key makes a second write impossible.
 */
export async function tellOwnerResolved(
  m: EntityManager,
  complaint: ComplaintEntity,
  record: CollectionRecordEntity,
): Promise<boolean> {
  if (record.estateId === null) return false;
  const estate = await m
    .getRepository(EstateEntity)
    .findOne({ where: { id: record.estateId } });
  const owner = estate
    ? await m
        .getRepository(EstateOwnerEntity)
        .findOne({ where: { id: estate.ownerId } })
    : null;
  if (!estate || !owner) return false;
  const repo = m.getRepository(NotificationEntity);
  const dedupeKey = `complaint-resolved:${complaint.id}`;
  if (await repo.findOne({ where: { dedupeKey } })) return false;
  await repo.save(
    repo.create({
      userId: owner.userId,
      factoryId: null,
      type: 'complaint',
      title: 'Weight query resolved',
      body: `The factory has resolved the weight query on your delivery of ${record.collectionDate} (${record.id}).`,
      isRead: false,
      readAt: null,
      referenceType: 'estate',
      referenceId: estate.id,
      referenceKey: null,
      dedupeKey,
    }),
  );
  return true;
}

/** The audit row of a step; inside the step's transaction, fail-closed. */
export function auditStep(
  audit: Pick<AuditService, 'recordOrThrow'>,
  m: EntityManager,
  actor: Actor,
  complaintId: number,
  action: string,
  extra: { details?: string; reason?: string } = {},
): Promise<void> {
  return audit.recordOrThrow(
    { name: actor.name, role: actor.role, sub: actor.sub },
    {
      action,
      module: 'Collection',
      record: complaintCode(complaintId),
      recordHref: complaintHref(complaintId),
      ...extra,
    },
    m,
  );
}
