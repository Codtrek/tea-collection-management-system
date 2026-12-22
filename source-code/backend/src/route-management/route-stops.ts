import type { Repository } from 'typeorm';
import type { EstateEntity } from '../estates/estate.entity';

/**
 * The stop number an estate gets when it joins the end of a route: one past the route's last stop,
 * or 1 on an empty route. Every write that puts an estate on a route must set it, because
 * `estates_route_stop_check` refuses an estate with a route but no stop number.
 */
export async function nextStopOrder(
  estates: Pick<Repository<EstateEntity>, 'find'>,
  routeId: number,
): Promise<number> {
  const onRoute = await estates.find({ where: { routeId } });
  return (
    onRoute.reduce((max, e) => Math.max(max, e.routeStopOrder ?? 0), 0) + 1
  );
}
