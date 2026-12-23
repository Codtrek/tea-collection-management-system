/**
 * Map points the app stores (the factory's location, an estate's pin) must be inside Sri Lanka.
 * The portal mirrors these bounds in `admin/src/lib/coordinates.ts`.
 */

/** Sri Lanka's bounding box, with a small margin (decimal degrees). */
export const SRI_LANKA_BOUNDS = {
  latMin: 5.85,
  latMax: 9.9,
  lngMin: 79.5,
  lngMax: 81.95,
};

export function insideSriLanka(lat: number, lng: number): boolean {
  const b = SRI_LANKA_BOUNDS;
  return (
    lat >= b.latMin && lat <= b.latMax && lng >= b.lngMin && lng <= b.lngMax
  );
}

/**
 * null when the point is acceptable: both empty, or both set inside Sri Lanka. Otherwise the
 * message to show. A point that would be inside with the two numbers swapped says so.
 */
export function locationRefusal(
  lat: number | null,
  lng: number | null,
): string | null {
  if (lat === null && lng === null) return null;
  if (lat === null || lng === null) {
    return 'Enter both latitude and longitude, or leave both empty.';
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return 'Latitude and longitude must be numbers.';
  }
  if (!insideSriLanka(lat, lng)) {
    const b = SRI_LANKA_BOUNDS;
    const swapped = insideSriLanka(lng, lat)
      ? ' It looks like latitude and longitude are swapped.'
      : '';
    return `That point is outside Sri Lanka (latitude ${b.latMin}–${b.latMax}, longitude ${b.lngMin}–${b.lngMax}).${swapped}`;
  }
  return null;
}
