import { describe, expect, it } from 'vitest'
import logRequest from './LogRequestPage.tsx?raw'
import requestDetail from './RequestDetailPage.tsx?raw'
import requestQueue from './RequestQueuePage.tsx?raw'
import itemsPage from './ItemsPage.tsx?raw'

/* #192 PR 2 — the pages use the item list and the "No charge" labels (the rules are tested in lib/items-logic). */
describe('#192 PR 2 pages', () => {
  it('the Log request form picks from the active items, not from batch names', () => {
    expect(logRequest).toContain('fertilizerService.listItems')
    expect(logRequest).toContain('requestItemOptions(')
    expect(logRequest).not.toContain('listBatches')
    expect(logRequest).toContain('to="/fertilizer/items"')
  })

  it('the request page shows the kind and "No charge" where a price would be', () => {
    expect(requestDetail).toContain('priceTodayLabel(r, currentPrice, prices.isPending)')
    expect(requestDetail).toContain('fixedPriceLabel(r)')
    expect(requestDetail).toContain('requestKindLabel(r.kind)')
    expect(requestDetail).toContain("r.noCharge\n            ? 'No charge'")
  })

  it('the queue has a Kind filter and marks beneficiary items', () => {
    expect(requestQueue).toContain('kind: filters.kind')
    expect(requestQueue).toContain("{ value: 'Beneficiary', label: 'Beneficiary items' }")
    expect(requestQueue).toContain("' · No charge'")
  })

  it('Deactivate asks first and counts the open requests; Reactivate is one click', () => {
    expect(itemsPage).toContain('onClick={() => (i.active ? setConfirming(i) : toggle.mutate(i))}')
    expect(itemsPage).toContain('fertilizerService.itemOpenRequests(confirming!.id)')
    expect(itemsPage).toContain('deactivateSummary(openRequests.data)')
    expect(itemsPage).toContain('confirmDisabled={openRequests.isPending}')
  })

  it('a waiting request whose item was deactivated offers only Reject, with the reason', () => {
    expect(requestDetail).toContain('inactiveItem={r.itemActive === false ? r.item : null}')
    expect(requestDetail).toContain('data-testid="inactive-item-notice"')
    expect(requestDetail).toMatch(/if \(inactiveItem\) \{[\s\S]*?onAction\('reject'\)[\s\S]*?\n {2}\}/)
  })
})
