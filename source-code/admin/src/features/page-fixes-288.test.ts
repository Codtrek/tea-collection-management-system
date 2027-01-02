import { describe, expect, it } from 'vitest'
import { ApiError, loadErrorMessage } from '@/lib/api'
import { initials } from '@/lib/format'
import collectionReportPage from './reports/CollectionReportPage.tsx?raw'
import leafPurchasePage from './reports/LeafPurchaseReportPage.tsx?raw'
import reportViewer from './reports/ReportViewer.tsx?raw'
import dispatchBoard from './dispatch/DispatchBoardPage.tsx?raw'
import reassignModal from './dispatch/ReassignRouteModal.tsx?raw'
import settlementList from './estates/SettlementListPage.tsx?raw'
import settlementProcess from './estates/SettlementProcessPage.tsx?raw'
import unsettledOwners from './estates/UnsettledOwnersPage.tsx?raw'

/* Bug hunt #288: the page fixes that have no layout or backend test of their own. */

describe('#3: a refusal the user can act on is shown, not a generic error', () => {
  it('uses the server message for a 400 or 409, the fallback otherwise', () => {
    const noPrice = new ApiError(409, 'Set the leaf price first (Factory Setup → Grade rates).')
    expect(loadErrorMessage(noPrice, 'Something went wrong.')).toBe('Set the leaf price first (Factory Setup → Grade rates).')
    expect(loadErrorMessage(new ApiError(400, 'from/to must be a real date (YYYY-MM-DD).'), 'x')).toBe('from/to must be a real date (YYYY-MM-DD).')
    expect(loadErrorMessage(new ApiError(500, 'Internal server error'), 'Something went wrong.')).toBe('Something went wrong.')
    expect(loadErrorMessage(new Error('network'), 'Something went wrong.')).toBe('Something went wrong.')
    expect(loadErrorMessage(new ApiError(409, ''), 'fallback')).toBe('fallback')
  })

  it('the three settlement pages use it', () => {
    for (const src of [settlementList, settlementProcess, unsettledOwners]) {
      expect(src).toMatch(/description=\{loadErrorMessage\(error, /)
    }
  })
})

describe('#12: the Collection and Leaf Purchase reports count demo estates by default, like the Dashboard', () => {
  it('in every build, not only in development', () => {
    for (const src of [collectionReportPage, leafPurchasePage]) {
      expect(src).toContain('const DEMO_DEFAULT = true')
      expect(src).not.toContain('import.meta.env.DEV')
    }
  })
})

describe('#23: route dates read like every other date in the portal', () => {
  it('the dispatch board and the reassign modal format the next collection day', () => {
    expect(dispatchBoard).toContain('(next ${formatDate(r.nextCollectionDay)})')
    expect(reassignModal).toContain('(next on ${formatDate(picked.nextCollectionDay)})')
  })
})

describe('#24: avatar initials use only letters and digits', () => {
  it('leaves out bracketed parts and punctuation', () => {
    expect(initials('Ambewela Estate (demo)')).toBe('AE')
    expect(initials('N. Jayasinghe (demo)')).toBe('NJ')
    expect(initials('K. Perera')).toBe('KP')
    expect(initials('Sandaru Tea Estate')).toBe('SE')
    expect(initials('Madulsima')).toBe('MA')
    expect(initials('- Estate -')).toBe('ES')
    expect(initials('(demo)')).toBe('?')
    expect(initials('')).toBe('?')
  })
})

describe('#25: the export button says what it makes', () => {
  it('is "Export CSV", not "Export Excel"', () => {
    expect(reportViewer).toContain('Export CSV')
    expect(reportViewer).not.toContain('Export Excel')
  })
})
