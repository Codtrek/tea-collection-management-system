import { describe, expect, it } from 'vitest'
import { htmlOf, textOf } from '@/features/routes/test-render'
import { EstateLocationField } from './EstateLocationField'

/* Static render only (no DOM here): clicking, dragging and pasting are covered by e2e/estate-location.spec.ts. */
describe('EstateLocationField', () => {
  const factory = { lat: 6.95, lng: 80.78 }

  it('without a pin: says so, mentions the factory centre, and Clear is disabled', () => {
    const text = textOf(<EstateLocationField value={null} onChange={() => {}} factory={factory} />)
    expect(text).toContain('Map location (optional)')
    expect(text).toContain('No pin set. The map is centred on the factory.')
    const html = htmlOf(<EstateLocationField value={null} onChange={() => {}} factory={factory} />)
    expect(/<button[^>]*>Clear location<\/button>/.exec(html)?.[0]).toContain('disabled=""')
  })

  it('with a pin: shows it with six decimals and Clear is enabled', () => {
    const value = { lat: 6.876361, lng: 79.902 }
    expect(textOf(<EstateLocationField value={value} onChange={() => {}} factory={null} />)).toContain('Pin: 6.876361, 79.902000')
    const html = htmlOf(<EstateLocationField value={value} onChange={() => {}} factory={null} />)
    expect(/<button[^>]*>Clear location<\/button>/.exec(html)?.[0]).not.toContain('disabled=""')
  })

  it('offers the paste box with both accepted formats, and its button never submits the form', () => {
    const html = htmlOf(<EstateLocationField value={null} onChange={() => {}} factory={null} />)
    expect(textOf(<EstateLocationField value={null} onChange={() => {}} factory={null} />)).toContain(
      `For example 6.8764, 79.9020 or 6°52'34.9"N 79°54'07.2"E`,
    )
    expect(/<button[^>]*>Use<\/button>/.exec(html)?.[0]).toContain('type="button"')
    expect(/<button[^>]*>Clear location<\/button>/.exec(html)?.[0]).toContain('type="button"')
  })
})
