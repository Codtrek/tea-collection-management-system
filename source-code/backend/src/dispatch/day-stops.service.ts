import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import { CollectionRecordEntity } from '../collections/collection-record.entity';
import { EstateEntity } from '../estates/estate.entity';
import { FertilizerDeliveryEntity } from '../fertilizer/fertilizer-delivery.entity';
import { FertilizerRequestEntity } from '../fertilizer/fertilizer-request.entity';
import { buildDayStops, type DayStop, type EstateGeo } from './day-stops';

/**
 * Loads the stops of the given routes on one date (day-stops.ts holds the rules): the date's
 * collection records on each route and its fertilizer deliveries scheduled that day (cancelled
 * ones left out). The board's progress counts and its map both read this, so a fertilizer-only
 * visit counts as a stop the agent has to make.
 */
@Injectable()
export class DayStopsService {
  constructor(
    @InjectRepository(CollectionRecordEntity)
    private readonly records: Repository<CollectionRecordEntity>,
    @InjectRepository(FertilizerDeliveryEntity)
    private readonly deliveries: Repository<FertilizerDeliveryEntity>,
    @InjectRepository(FertilizerRequestEntity)
    private readonly requests: Repository<FertilizerRequestEntity>,
    @InjectRepository(EstateEntity)
    private readonly estates: Repository<EstateEntity>,
  ) {}

  async forRoutes(
    routeIds: number[],
    date: string,
  ): Promise<Map<number, DayStop[]>> {
    const out = new Map<number, DayStop[]>();
    if (routeIds.length === 0) return out;
    const [records, deliveries] = await Promise.all([
      this.records.find({
        where: { routeId: In(routeIds), collectionDate: date },
      }),
      this.deliveries.find({
        where: {
          routeId: In(routeIds),
          scheduledDate: date,
          cancelledAt: IsNull(),
        },
      }),
    ]);
    const requestIds = [...new Set(deliveries.map((d) => d.requestId))];
    const requests = requestIds.length
      ? await this.requests.find({ where: { id: In(requestIds) } })
      : [];
    const requestById = new Map(requests.map((r) => [r.id, r]));
    const estateIds = [
      ...new Set([
        ...records
          .map((r) => r.estateId)
          .filter((id): id is number => id !== null),
        ...deliveries.map((d) => d.estateId),
      ]),
    ];
    const estateRows = estateIds.length
      ? await this.estates.find({ where: { id: In(estateIds) } })
      : [];
    const geo = new Map<number, EstateGeo>(
      estateRows.map((e) => [
        e.id,
        {
          id: e.id,
          name: e.name,
          lat: e.lat !== null ? Number(e.lat) : null,
          lng: e.lng !== null ? Number(e.lng) : null,
          routeId: e.routeId,
          stopOrder: e.routeStopOrder,
        },
      ]),
    );
    for (const routeId of routeIds) {
      out.set(
        routeId,
        buildDayStops({
          routeId,
          records: records
            .filter((r) => r.routeId === routeId)
            .map((r) => ({
              id: r.id,
              estateId: r.estateId,
              estateName: r.estateName,
              status: r.status,
              weightKg: Number(r.weightKg),
              timeline: r.timeline ?? null,
            })),
          deliveries: deliveries
            .filter((d) => d.routeId === routeId)
            .map((d) => {
              const request = requestById.get(d.requestId);
              return {
                id: d.id,
                estateId: d.estateId,
                item: request?.item ?? 'Fertilizer',
                qtyKg: Number(
                  d.deliveredQtyKg ??
                    d.handoverQtyKg ??
                    request?.quantityKg ??
                    0,
                ),
                outcome: d.outcome,
                recordedAt: d.recordedAt ? d.recordedAt.toISOString() : null,
              };
            }),
          estates: geo,
        }),
      );
    }
    return out;
  }
}
