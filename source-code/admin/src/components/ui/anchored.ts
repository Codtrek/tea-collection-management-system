import { useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react'

/*
  Positions a floating panel (a dropdown, a menu) that renders through a portal, next to its
  trigger. The portal goes into the trigger's dialog when it has one — so the list stays inside
  the aria-modal tree screen readers are limited to — and to the document body otherwise: `position: fixed` from the trigger's box, kept in place on scroll
  (any scroll container) and resize, and flipped above when there's no room below.

  Z-order comes from the shared scale (index.css `--z-*`): a panel opened inside a dialog sits
  just above dialogs; anywhere else at the dropdown level.
*/
export function useAnchoredStyle(
  anchor: RefObject<HTMLElement | null>,
  open: boolean,
  opts: { align?: 'left' | 'right'; gap?: number; matchWidth?: boolean; estimatedHeight?: number } = {},
): { style: CSSProperties; container: HTMLElement | null } {
  const { align = 'left', gap = 6, matchWidth = false, estimatedHeight = 280 } = opts
  const [style, setStyle] = useState<CSSProperties>({ position: 'fixed', visibility: 'hidden' })
  const [container, setContainer] = useState<HTMLElement | null>(null)

  useLayoutEffect(() => {
    if (!open || !anchor.current) return
    const el = anchor.current
    const place = () => {
      const r = el.getBoundingClientRect()
      const below = window.innerHeight - r.bottom
      const above = r.top
      const flip = below < estimatedHeight + gap && above > below
      const dialog = el.closest<HTMLElement>('[role="dialog"]')
      const inDialog = dialog !== null
      setContainer(dialog ?? document.body)
      setStyle({
        position: 'fixed',
        zIndex: inDialog ? 'var(--z-modal-dropdown)' : 'var(--z-dropdown)',
        ...(flip ? { bottom: window.innerHeight - r.top + gap } : { top: r.bottom + gap }),
        ...(align === 'right' ? { right: window.innerWidth - r.right } : { left: r.left }),
        ...(matchWidth ? { width: r.width } : {}),
        // never taller than the room on its side
        maxHeight: Math.max(120, (flip ? above : below) - gap - 8),
      })
    }
    place()
    window.addEventListener('resize', place)
    // capture: also follows scrolling inside modals, tables and the page
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [anchor, open, align, gap, matchWidth, estimatedHeight])

  return { style, container }
}
