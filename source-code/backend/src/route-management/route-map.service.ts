import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { actorFactoryId } from '../auth/session-check';
import { DispatchSettingsService } from '../dispatch/dispatch-settings.service';
import { EstateMembershipEntity } from '../estates/estate-membership.entity';
import { formatEstateId } from '../estates/estate-map';
import { EstateOwnerEntity } from '../estates/estate-owner.entity';
import { EstateEntity } from '../estates/estate.entity';
import { RouteEntity } from '../estates/route.entity';
import type { RoutesActor } from './route-stop-change.service';

export interface MapEstate {
  estateId: number;
  estateNo: string;
  name: string;
  ownerName: string | null;
  location: string;
  supplierNo: string | null;
  lat: number | null;
  lng: number | null;
  routeId: number | null;
  routeCode: string | null;
  routeName: string | null;
  stopOrder: number | null;
}

export interface RouteMap {
  factory: { lat: number; lng: number } | null;
  routeId: number;
  /** The factory's estates that have a map pin: on this route, on another, or on none. */
  estates: MapEstate[];
  /** The ones with no pin, listed so they can still be added. */
  noLocation: MapEstate[];
}

/**
 * The editor's map and the "Unassigned estates" list (Routes-Addendum §5). An estate belongs to
 * the factory when it is on one of the factory's routes or supplies it (approved or suspended).
 */
@Injectable()
export class RouteMapService {
  constructor(
    @InjectRepository(RouteEntity)
    private readonly routes: Repository<RouteEntity>,
    @InjectRepository(EstateEntity)
    private readonly estates: Repository<EstateEntity>,
    @InjectRepository(EstateOwnerEntity)
    private readonly owners: Repository<EstateOwnerEntity>,
    @InjectRepository(EstateMembershipEntity)
    private readonly links: Repository<EstateMembershipEntity>,
    private readonly settings: DispatchSettingsService,
  ) {}

  async mapData(actor: RoutesActor, routeId: number): Promise<RouteMap> {
    const factoryId = actorFactoryId(actor);
    const route = await this.routes.findOne({
      where: { id: routeId, factoryId },
    });
    if (!route) throw new NotFoundException(`No route ${routeId}.`);
    const all = await this.factoryEstates(factoryId);
    return {
      factory: await this.settings.factoryLocation(factoryId),
      routeId,
      estates: all.filter((e) => e.lat !== null && e.lng !== null),
      noLocation: all.filter((e) => e.lat === null || e.lng === null),
    };
  }

  /** The factory's suppliers that are on no route. */
  async unassigned(actor: RoutesActor): Promise<MapEstate[]> {
    const factoryId = actorFactoryId(actor);
    return (await this.factoryEstates(factoryId)).filter(
      (e) => e.routeId === null,
    );
  }

  private async factoryEstates(factoryId: number): Promise<MapEstate[]> {
    const routes = await this.routes.find({ where: { factoryId } });
    const byId = new Map(routes.map((r) => [r.id, r]));
    const links = (await this.links.find({ where: { factoryId } })).filter(
      (l) => l.status === 'approved' || l.status === 'suspended',
    );
    const supplierNo = new Map(links.map((l) => [l.estateId, l.supplierNo]));
    const onRoutes = routes.length
      ? await this.estates.find({ where: { routeId: In([...byId.keys()]) } })
      : [];
    const linkedIds = links
      .map((l) => l.estateId)
      .filter((id) => !onRoutes.some((e) => e.id === id));
    const linked = linkedIds.length
      ? await this.estates.find({ where: { id: In(linkedIds) } })
      : [];
    // a linked estate on another factory's route is that factory's stop, not ours
    const mine = [
      ...onRoutes,
      ...linked.filter((e) => e.routeId === null || byId.has(e.routeId)),
    ];
    const ownerIds = [...new Set(mine.map((e) => e.ownerId))];
    const owners = ownerIds.length
      ? await this.owners.find({ where: { id: In(ownerIds) } })
      : [];
    const ownerName = new Map(owners.map((o) => [o.id, o.name]));
    return mine
      .map((e) => {
        const r = e.routeId !== null ? byId.get(e.routeId) : undefined;
        return {
          estateId: e.id,
          estateNo: formatEstateId(e.id),
          name: e.name,
          ownerName: ownerName.get(e.ownerId) ?? null,
          location: e.location,
          supplierNo: supplierNo.get(e.id) ?? null,
          lat: e.lat !== null ? Number(e.lat) : null,
          lng: e.lng !== null ? Number(e.lng) : null,
          routeId: r ? r.id : null,
          routeCode: r ? r.code : null,
          routeName: r ? (r.name ?? `Route ${r.id}`) : null,
          stopOrder: r ? e.routeStopOrder : null,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }
}
