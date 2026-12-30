import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { RequestComplaintBanner } from './ComplaintBanner'

const render = (complaints: Array<{ id: string; status: 'open' | 'acknowledged' | 'resolved' }>) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <RequestComplaintBanner complaints={complaints} />
    </MemoryRouter>,
  )
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')

describe('the request page complaint banner', () => {
  it('shows the newest complaint with its status and a link, and counts the earlier ones', () => {
    const text = render([
      { id: 'C-9', status: 'acknowledged' },
      { id: 'C-3', status: 'resolved' },
    ])
    expect(text).toContain('Fertilizer complaint')
    expect(text).toContain('Acknowledged')
    expect(text).toContain('(1 earlier)')
    expect(text).toContain('Open C-9')
  })

  it('is not there without a complaint', () => {
    expect(render([])).toBe('')
  })
})
