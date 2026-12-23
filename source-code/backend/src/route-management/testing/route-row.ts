import type { RouteEntity } from '../../estates/route.entity';

/** A whole, active route row for specs: the code follows the id unless a spec sets one. */
export function routeRow(
  fields: Pick<RouteEntity, 'id' | 'factoryId' | 'name'> & Partial<RouteEntity>,
): RouteEntity {
  return {
    code: `R${fields.id}`,
    area: null,
    status: 'active',
    createdByUserId: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    archivedAt: null,
    ...fields,
  };
}
