import { BadRequestException } from '@nestjs/common';
import { locationRefusal } from '../common/sri-lanka-location';

/** The estate's map pin as the `numeric(9,6)` columns hold it. */
export interface EstatePin {
  lat: string | null;
  lng: string | null;
}

/**
 * What a create or edit asks for the map pin. `undefined` when it sends neither value, so an edit
 * keeps the saved pin. Both null clears it. Throws a 400 with a readable reason when the pair is
 * not acceptable (one without the other, or outside Sri Lanka, swapped numbers included).
 */
export function requestedPin(input: {
  lat?: number | null;
  lng?: number | null;
}): EstatePin | undefined {
  if (input.lat === undefined && input.lng === undefined) return undefined;
  const lat = input.lat ?? null;
  const lng = input.lng ?? null;
  const why = locationRefusal(lat, lng);
  if (why) throw new BadRequestException(why);
  if (lat === null || lng === null) return { lat: null, lng: null };
  return { lat: lat.toFixed(6), lng: lng.toFixed(6) };
}

/** "6.876361, 79.902000", or null when the estate has no pin. */
export function pinLabel(pin: EstatePin): string | null {
  if (pin.lat === null || pin.lng === null) return null;
  return `${Number(pin.lat).toFixed(6)}, ${Number(pin.lng).toFixed(6)}`;
}

/** The audit detail for a pin change, or null when the pin is unchanged. */
export function pinChangeDetail(
  before: EstatePin,
  after: EstatePin,
): string | null {
  const a = pinLabel(before);
  const b = pinLabel(after);
  if (a === b) return null;
  return `Map location: ${a ?? '—'} → ${b ?? 'cleared'}`;
}
