import { describe, expect, it } from 'vitest'
import { formatLatLng, locationProblem, parseCoordinates } from './coordinates'

const ok = (text: string) => {
  const r = parseCoordinates(text)
  if (!r.ok) throw new Error(`expected "${text}" to parse, got: ${r.error}`)
  return r.point
}
const error = (text: string) => {
  const r = parseCoordinates(text)
  if (r.ok) throw new Error(`expected "${text}" to be refused, got ${formatLatLng(r.point)}`)
  return r.error
}

describe('parseCoordinates', () => {
  it('reads degrees-minutes-seconds as copied from a map app', () => {
    expect(ok(`6°52'34.9"N 79°54'07.2"E`)).toEqual({ lat: 6.876361, lng: 79.902 })
  })

  it('reads decimal degrees, comma or space separated', () => {
    expect(ok('6.8764, 79.9020')).toEqual({ lat: 6.8764, lng: 79.902 })
    expect(ok('6.8764 79.9020')).toEqual({ lat: 6.8764, lng: 79.902 })
    expect(ok('  (6.8764,79.9020)  ')).toEqual({ lat: 6.8764, lng: 79.902 })
    expect(ok('+6.8764; +79.9020')).toEqual({ lat: 6.8764, lng: 79.902 })
  })

  it('accepts typographic primes, º, letters first, and longitude first when lettered', () => {
    expect(ok('6°52′34.9″N, 79°54′07.2″E')).toEqual({ lat: 6.876361, lng: 79.902 })
    expect(ok(`6º52'34.9"N 79º54'07.2"E`)).toEqual({ lat: 6.876361, lng: 79.902 })
    expect(ok(`N 6°52'34.9" E 79°54'07.2"`)).toEqual({ lat: 6.876361, lng: 79.902 })
    expect(ok(`79°54'07.2"E 6°52'34.9"N`)).toEqual({ lat: 6.876361, lng: 79.902 })
    expect(ok('6.8764° N, 79.9020° E')).toEqual({ lat: 6.8764, lng: 79.902 })
    expect(ok(`6°52'N 79°54'E`)).toEqual({ lat: 6.866667, lng: 79.9 })
  })

  it('S and W are negative, so they land outside Sri Lanka', () => {
    expect(error(`6°52'34.9"S 79°54'07.2"E`)).toBe('That point is outside Sri Lanka.')
    expect(error('-6.8764, 79.9020')).toBe('That point is outside Sri Lanka.')
  })

  it('explains unreadable input with both accepted formats', () => {
    const message = `Couldn't read that. Paste it as 6.8764, 79.9020 or 6°52'34.9"N 79°54'07.2"E.`
    expect(error('Kandapola Road, Nuwara Eliya')).toBe(message)
    expect(error('6.8764')).toBe(message)
    expect(error('6.8764, 79.9020, 12')).toBe(message)
    expect(error('6 52 34.9 79 54 7.2')).toBe(message)
    expect(error('')).toBe('Paste the coordinates first.')
  })

  it('refuses minutes or seconds of 60 or more, and two latitudes', () => {
    expect(error(`6°75'00"N 79°54'07.2"E`)).toBe('Minutes and seconds must be under 60.')
    expect(error(`6°52'34.9"N 7°54'07.2"N`)).toBe('Give one latitude (N or S) and one longitude (E or W).')
  })

  it('spots swapped numbers', () => {
    expect(error('79.9020, 6.8764')).toBe('That point is outside Sri Lanka. It looks like latitude and longitude are swapped.')
  })

  it('refuses a point outside Sri Lanka', () => {
    expect(error('13.0827, 80.2707')).toBe('That point is outside Sri Lanka.')
  })
})

describe('locationProblem / formatLatLng', () => {
  it('accepts Sri Lanka, edges included', () => {
    expect(locationProblem(5.85, 79.5)).toBeNull()
    expect(locationProblem(9.9, 81.95)).toBeNull()
    expect(locationProblem(10, 80)).toBe('That point is outside Sri Lanka.')
  })

  it('formats six decimals', () => {
    expect(formatLatLng({ lat: 6.9, lng: 80.1 })).toBe('6.900000, 80.100000')
  })
})
