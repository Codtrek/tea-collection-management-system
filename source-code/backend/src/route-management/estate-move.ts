import { type EntityManager, In } from 'typeorm';
import { CollectionRecordEntity } from '../collections/collection-record.entity';
import type { RouteScheduleService } from '../dispatch/route-schedule.service';
import { EstateMembershipEntity } from '../estates/estate-membership.entity';
import { FertilizerDeliveryEntity } from '../fertilizer/fertilizer-delivery.entity';
import { CANCELLABLE, WITH_AGENT } from '../fertilizer/fertilizer-flow';
import { FertilizerRequestEntity } from '../fertilizer/fertilizer-request.entity';

/** Uncollected: still to be picked up, so it follows the estate to its new route. */
export const UNCOLLECTED: CollectionRecordEntity['status'][] = [
  'submitted',
  'approved',
  'agent_assigned',
];

export interface EstateMove {
  estateId: number;
  factoryId: number;
  fromRouteId: number;
  toRouteId: number;
  /** the first day on the new route: today, or tomorrow once collection has started */
  effective: string;
}

/** Everything that follows an estate to its new route. Finished history stays where it was. */
export interface EstateMovePlan {
  /** the factory link (approved or suspended) */
  links: EstateMembershipEntity[];
  /** uncollected collections dated from `effective` on */
  records: CollectionRecordEntity[];
  /** fertilizer requests nothing has been handed over for yet */
  requests: FertilizerRequestEntity[];
  /** deliveries not handed over, with the date they move to on the new route */
  deliveries: { row: FertilizerDeliveryEntity; newDate: string }[];
}

/**
 * The one place that decides what moves with an estate (Routes-Addendum §4). The real move
 * (`RouteStopChangeService.followEstate`) writes exactly this; the editor's preview shows
 * exactly this. Reads only.
 */
export async function whatMovesWith(
  m: EntityManager,
  schedule: RouteScheduleService,
  move: EstateMove,
): Promise<EstateMovePlan> {
  const { estateId, factoryId, fromRouteId: from, toRouteId: to } = move;

  const links = (
    await m.getRepository(EstateMembershipEntity).find({
      where: { estateId, factoryId },
    })
  ).filter((l) => l.status === 'approved' || l.status === 'suspended');

  const records = (
    await m.getRepository(CollectionRecordEntity).find({
      where: { estateId, routeId: from },
    })
  ).filter(
    (r) => UNCOLLECTED.includes(r.status) && r.collectionDate >= move.effective,
  );

  const requests = (
    await m.getRepository(FertilizerRequestEntity).find({
      where: { estateId, routeId: from },
    })
  ).filter((q) => CANCELLABLE.includes(q.status));

  const deliveries: EstateMovePlan['deliveries'] = [];
  for (const d of await m.getRepository(FertilizerDeliveryEntity).find({
    where: { estateId, routeId: from },
  })) {
    if (
      d.cancelledAt !== null ||
      d.outcome !== null ||
      d.handoverAt !== null ||
      d.pickupAgentId !== null
    ) {
      continue;
    }
    const day =
      d.scheduledDate < move.effective ? move.effective : d.scheduledDate;
    const newDate = (await schedule.isScheduled(to, day))
      ? day
      : ((await schedule.nextCollectionDay(to, day)) ?? day);
    deliveries.push({ row: d, newDate });
  }

  return { links, records, requests, deliveries };
}

/**
 * Fertilizer already with an agent travels on the old route's run: the estate can't move until
 * that delivery is done. The refusal text, or null when nothing is with an agent.
 */
export async function withAgentRefusal(
  m: EntityManager,
  moving: { id: number; name: string; routeId: number | null }[],
): Promise<string | null> {
  if (moving.length === 0) return null;
  const requests = await m.getRepository(FertilizerRequestEntity).find({
    where: { estateId: In(moving.map((e) => e.id)) },
  });
  for (const e of moving) {
    const out = requests.find(
      (q) =>
        q.estateId === e.id &&
        q.routeId === e.routeId &&
        WITH_AGENT.includes(q.status),
    );
    if (out) {
      return `${e.name} has fertilizer with an agent (${out.status}). Move it after that delivery.`;
    }
  }
  return null;
}
