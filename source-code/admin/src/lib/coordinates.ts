/*
  Map points typed or pasted by staff: an estate's pin. Accepts the two forms people copy from map
  apps: decimal degrees ("6.8764, 79.9020") and degrees-minutes-seconds
  (6°52'34.9"N 79°54'07.2"E). Every point must be inside Sri Lanka: the server checks the same box
  (backend/src/common/sri-lanka-location.ts) and refuses anything else.
*/

export interface LatLng {
  lat: number
  lng: number
}

/** Sri Lanka's bounding box, with a small margin (decimal degrees). Mirrors the server's SRI_LANKA_BOUNDS. */
export const SRI_LANKA_BOUNDS = { latMin: 5.85, latMax: 9.9, lngMin: 79.5, lngMax: 81.95 }

export const COORDINATE_EXAMPLE = `6.8764, 79.9020 or 6°52'34.9"N 79°54'07.2"E`

export function insideSriLanka(lat: number, lng: number): boolean {
  const b = SRI_LANKA_BOUNDS
  return lat >= b.latMin && lat <= b.latMax && lng >= b.lngMin && lng <= b.lngMax
}

/** null when the point may be saved; otherwise what to tell the user (swapped numbers say so). */
export function locationProblem(lat: number, lng: number): string | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return 'Latitude and longitude must be numbers.'
  if (insideSriLanka(lat, lng)) return null
  if (insideSriLanka(lng, lat)) return 'That point is outside Sri Lanka. It looks like latitude and longitude are swapped.'
  return 'That point is outside Sri Lanka.'
}

/** Six decimals (about 10 cm), as the server stores it. */
export const round6 = (n: number) => Math.round(n * 1e6) / 1e6

/** "6.876361, 79.902000" */
export function formatLatLng(p: LatLng): string {
  return `${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}`
}

const NUM = String.raw`(\d+(?:\.\d+)?)`
/** degrees (optionally signed), then optional ° with minutes ' and seconds " */
const BODY = String.raw`([+-]?\d+(?:\.\d+)?)\s*(?:°\s*(?:${NUM}\s*'\s*)?(?:${NUM}\s*"\s*)?)?`
// a hemisphere letter before the number, or after it: never both, so "N 6° E 79°" splits right
const LETTER_FIRST = new RegExp(String.raw`([NSEW])\s*${BODY}`, 'iy')
const LETTER_AFTER = new RegExp(String.raw`${BODY}([NSEW])?`, 'iy')
const SEPARATOR = /\s*[,;]?\s*/y

interface Part {
  value: number
  letter: string | null
}

function readPart(text: string, at: number): { part: Part; end: number } | { error: string } | null {
  for (const re of [LETTER_FIRST, LETTER_AFTER]) {
    re.lastIndex = at
    const m = re.exec(text)
    if (!m || m[0].length === 0) continue
    const [letter, deg, min, sec] = re === LETTER_FIRST ? [m[1], m[2], m[3], m[4]] : [m[4], m[1], m[2], m[3]]
    const minutes = min ? Number(min) : 0
    const seconds = sec ? Number(sec) : 0
    if (minutes >= 60 || seconds >= 60) return { error: 'Minutes and seconds must be under 60.' }
    const d = Number(deg)
    let value = Math.abs(d) + minutes / 60 + seconds / 3600
    const l = letter ? letter.toUpperCase() : null
    if (d < 0 || deg.startsWith('-') || l === 'S' || l === 'W') value = -value
    return { part: { value, letter: l }, end: re.lastIndex }
  }
  return null
}

/**
 * Reads a pasted point. Decimal ("6.8764, 79.9020", "6.8764 79.9020") or DMS
 * (6°52'34.9"N 79°54'07.2"E, also with ′ ″ º, letters before the numbers, or E/W first).
 * Without N/S/E/W letters the first number is the latitude.
 */
export function parseCoordinates(input: string): { ok: true; point: LatLng } | { ok: false; error: string } {
  const unreadable = { ok: false as const, error: `Couldn't read that. Paste it as ${COORDINATE_EXAMPLE}.` }
  const text = input
    .trim()
    .replace(/^[([]\s*|\s*[)\]]$/g, '')
    .replace(/[′’‘`´]/g, "'")
    .replace(/''/g, '"')
    .replace(/[″“”]/g, '"')
    .replace(/[º˚]/g, '°')
  if (!text) return { ok: false, error: 'Paste the coordinates first.' }

  const first = readPart(text, 0)
  if (!first) return unreadable
  if ('error' in first) return { ok: false, error: first.error }
  SEPARATOR.lastIndex = first.end
  SEPARATOR.exec(text)
  const second = readPart(text, SEPARATOR.lastIndex)
  if (!second) return unreadable
  if ('error' in second) return { ok: false, error: second.error }
  if (second.end !== text.length) return unreadable

  const a = first.part
  const b = second.part
  const axis = (l: string | null) => (l === null ? null : l === 'N' || l === 'S' ? 'lat' : 'lng')
  const axisA = axis(a.letter)
  const axisB = axis(b.letter)
  if (axisA && axisA === axisB) return { ok: false, error: 'Give one latitude (N or S) and one longitude (E or W).' }
  // letters decide which is which; without them the first number is the latitude
  const latFirst = axisA ? axisA === 'lat' : axisB ? axisB === 'lng' : true
  const lat = round6(latFirst ? a.value : b.value)
  const lng = round6(latFirst ? b.value : a.value)
  const problem = locationProblem(lat, lng)
  if (problem) return { ok: false, error: problem }
  return { ok: true, point: { lat, lng } }
}
