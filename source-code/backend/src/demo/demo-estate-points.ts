/**
 * Where the demo estates sit: six points per route along a real road out of Nuwara Eliya, so a
 * route on the dispatch map is a sensible run along one road instead of dots scattered in a box.
 *
 * The points were sampled once (2 Dec 2026) from road geometry (OpenStreetMap data, routed with
 * OSRM) and are hard-coded here, so the seed never needs the network. Each route owns its own
 * stretch of road; consecutive estates are 0.5–1.2 km apart. Demo data only: these are points on
 * the road near where an estate's collection point could be, not any real estate's location.
 */
export type LatLng = [lat: number, lng: number];

export const DEMO_ESTATE_POINTS: Record<
  string,
  { corridor: string; points: LatLng[] }
> = {
  'Route 2': {
    corridor: 'Hakgala road (A5 towards Welimada)',
    points: [
      [6.93708, 80.80386],
      [6.93284, 80.81059],
      [6.92925, 80.81893],
      [6.92512, 80.82547],
      [6.91895, 80.83149],
      [6.91312, 80.8343],
    ],
  },
  'Route 3': {
    corridor: 'A5 north towards Ramboda',
    points: [
      [6.96555, 80.76725],
      [6.97528, 80.76334],
      [6.98144, 80.75565],
      [6.98918, 80.75065],
      [6.99627, 80.74741],
      [6.99985, 80.74115],
    ],
  },
  'Route 4': {
    corridor: 'A7 towards Nanu Oya',
    points: [
      [6.95284, 80.77191],
      [6.94895, 80.76995],
      [6.94763, 80.76182],
      [6.94652, 80.75334],
      [6.94286, 80.74601],
      [6.93827, 80.73936],
    ],
  },
  'Route 5': {
    corridor: 'Kandapola road',
    points: [
      [6.96664, 80.77214],
      [6.97206, 80.7798],
      [6.96918, 80.78957],
      [6.97402, 80.79809],
      [6.97099, 80.80523],
      [6.97932, 80.80857],
    ],
  },
  'Route 6 (demo)': {
    corridor: 'Ambewela road, past the Hakgala junction',
    points: [
      [6.90404, 80.83317],
      [6.90515, 80.82646],
      [6.89962, 80.82385],
      [6.89003, 80.82128],
      [6.88187, 80.81634],
      [6.87711, 80.81332],
    ],
  },
  'Route 7 (demo)': {
    corridor: 'Kande Ela road, past Nanu Oya',
    points: [
      [6.9334, 80.7383],
      [6.92728, 80.73412],
      [6.92027, 80.73622],
      [6.91501, 80.73886],
      [6.91213, 80.74504],
      [6.91338, 80.75022],
    ],
  },
};

/** Nuwara Eliya town — the start of every corridor, and where a shift starts without a factory location. */
export const TOWN: LatLng = [6.9497, 80.7891];

/** The i-th demo estate's point on a route, or null when the route has no corridor here. */
export function demoEstatePoint(routeName: string, i: number): LatLng | null {
  return DEMO_ESTATE_POINTS[routeName]?.points[i] ?? null;
}
