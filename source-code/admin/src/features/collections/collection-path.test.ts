import { describe, expect, it } from 'vitest'
import { collectionPath } from './collection-path'

describe('collectionPath', () => {
  it('today’s references give the same path as before', () => {
    expect(collectionPath('AE-2026-04821')).toBe('/collections/AE-2026-04821')
    expect(collectionPath('GV-2026-0421', '/edit')).toBe('/collections/GV-2026-0421/edit')
  })

  it('old references still open: brackets stay readable, "#", "?" and "/" are encoded', () => {
    expect(collectionPath('AE(-2026-12345')).toBe('/collections/AE(-2026-12345')
    expect(collectionPath('#E-2026-12345')).toBe('/collections/%23E-2026-12345')
    expect(collectionPath('?/-2026-1')).toBe('/collections/%3F%2F-2026-1')
    // the router hands the page the decoded id back
    expect(decodeURIComponent(collectionPath('හව-2026-04821').slice('/collections/'.length))).toBe('හව-2026-04821')
  })
})
