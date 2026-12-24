import { describe, expect, it } from 'vitest'
import { htmlOf } from '@/features/routes/test-render'
import { Tabs } from './Tabs'

const noop = () => {}
const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'pay', label: 'Pay' },
  { id: 'documents', label: 'Documents' },
]

/*
  The scrolling itself (fade, arrows, keyboard, the selected tab into view) needs a real layout and
  is checked in e2e/tabs.spec.ts. Here: the first render, before anything is measured, is the plain
  row, so a row that fits looks exactly as before.
*/
describe('Tabs', () => {
  it('renders one tablist with every tab, the active one selected', () => {
    const html = htmlOf(<Tabs tabs={TABS} active="pay" onChange={noop} />)
    expect(html.match(/role="tablist"/g)).toHaveLength(1)
    expect(html.match(/role="tab"/g)).toHaveLength(3)
    expect(html).toMatch(/aria-selected="true"[^>]*>Pay/)
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1)
  })

  it('shows no arrows and no fade until the row is measured as too wide', () => {
    const html = htmlOf(<Tabs tabs={TABS} active="overview" onChange={noop} />)
    expect(html).not.toContain('data-tabs-arrow')
    expect(html).not.toContain('mask-image')
  })

  it('keeps the caller’s spacing on the outer row and scrolls instead of wrapping', () => {
    const html = htmlOf(<Tabs tabs={TABS} active="overview" onChange={noop} className="mb-4" />)
    expect(html).toMatch(/^<div class="[^"]*\bmb-4\b/)
    expect(html).toMatch(/role="tablist"[^>]*class="[^"]*overflow-x-auto/)
    expect(html).not.toContain('flex-wrap')
  })
})
