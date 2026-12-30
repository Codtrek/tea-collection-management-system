import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactNode } from 'react'
import { RaiseComplaintModal } from './RaiseComplaintModal'

// the modal renders in a portal; here it renders in place so its text can be read
vi.mock('@/components/ui/Modal', () => ({
  Modal: ({ open, title, children, footer }: { open: boolean; title: ReactNode; children: ReactNode; footer: ReactNode }) =>
    open ? (
      <div>
        <h2>{title}</h2>
        {children}
        <footer>{footer}</footer>
      </div>
    ) : null,
}))

const html = (sending = false) =>
  renderToStaticMarkup(<RaiseComplaintModal open deliveryId="GV-2026-0001" sending={sending} onClose={() => {}} onSubmit={() => {}} />)

describe('raise a weight complaint', () => {
  it('says it is a weight complaint only, not wet leaf or quality', () => {
    const text = html().replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
    expect(text).toContain('Weight complaint')
    expect(text).toContain('Only for a problem with the weight of delivery GV-2026-0001')
    expect(text).toContain('Wet leaf or poor quality is not a weight complaint')
    expect(text).toContain('What is wrong with the weight? (required)')
  })

  it('the raise button is off until there is a description, and while sending', () => {
    const button = (h: string) => /<button[^>]*>(?:(?!<\/button>).)*Raise weight complaint/.exec(h)?.[0] ?? ''
    expect(button(html())).toContain('disabled')
    expect(button(html(true))).toContain('disabled')
  })
})
