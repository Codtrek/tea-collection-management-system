import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/cn'

export interface TabItem {
  id: string
  label: string
}

export interface TabsProps {
  tabs: TabItem[]
  active: string
  onChange: (id: string) => void
  className?: string
}

/** px of slack before a side counts as "more tabs there" (sub-pixel widths at browser zoom) */
const EDGE = 2
const FADE = '2.5rem'
/** a mask uses only the alpha of its gradient, so this is "fully shown", not a colour on screen */
const SHOWN = 'black'

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

/**
 * Underline tab bar used by DetailPageWithTabs and multi-section screens.
 *
 * When the tabs don't fit, the row scrolls sideways (it never wraps and never widens the page):
 * the side with hidden tabs fades out and gets a small arrow that scrolls the row. Every tab stays
 * in the Tab order; ArrowLeft / ArrowRight / Home / End move focus between tabs, and a focused or
 * selected tab is scrolled into view. When everything fits, the row looks as it always did.
 */
export function Tabs({ tabs, active, onChange, className }: TabsProps) {
  const scrollerRef = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ left: false, right: false })

  const measure = useCallback(() => {
    const el = scrollerRef.current
    if (!el) return
    const left = el.scrollLeft > EDGE
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - EDGE
    setEdges((prev) => (prev.left === left && prev.right === right ? prev : { left, right }))
  }, [])

  // The selected tab is kept in view (e.g. a `?tab=documents` link) until the user scrolls the row
  // themselves: the first layout may still change (data, fonts, the sidebar), so it is re-done on
  // every resize while pending.
  const revealPending = useRef(true)
  const revealActive = useCallback(() => {
    const el = scrollerRef.current
    const tab = el?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
    if (el && tab) reveal(el, tab)
  }, [])
  const userScrolls = () => {
    revealPending.current = false
  }

  // re-measure whenever the row or any tab changes size (window resize, sidebar collapse, fonts)
  const tabKey = tabs.map((t) => `${t.id}:${t.label}`).join('|')
  useEffect(() => {
    const el = scrollerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      if (revealPending.current) revealActive()
      measure()
    })
    observer.observe(el)
    for (const child of Array.from(el.children)) observer.observe(child)
    return () => observer.disconnect()
  }, [measure, revealActive, tabKey])

  // a newly selected tab is brought into view, without moving the page
  useEffect(() => {
    revealPending.current = true
    revealActive()
  }, [active, tabKey, revealActive])

  const scrollByPage = (dir: -1 | 1) => {
    const el = scrollerRef.current
    if (!el) return
    userScrolls()
    el.scrollBy({ left: dir * el.clientWidth * 0.8, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const buttons = Array.from(scrollerRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [])
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (i < 0) return
    const next =
      e.key === 'ArrowRight' ? buttons[(i + 1) % buttons.length]
      : e.key === 'ArrowLeft' ? buttons[(i - 1 + buttons.length) % buttons.length]
      : e.key === 'Home' ? buttons[0]
      : e.key === 'End' ? buttons[buttons.length - 1]
      : undefined
    if (!next) return
    e.preventDefault()
    next.focus()
  }

  // fade only the side(s) that have hidden tabs; no mask at all when everything fits
  const mask =
    edges.left || edges.right
      ? `linear-gradient(to right, ${edges.left ? `transparent, ${SHOWN} ${FADE}` : SHOWN}, ${edges.right ? `${SHOWN} calc(100% - ${FADE}), transparent` : SHOWN})`
      : undefined

  return (
    <div className={cn('relative shadow-[inset_0_-1px_0_var(--color-border)]', className)}>
      <div
        ref={scrollerRef}
        role="tablist"
        onScroll={measure}
        onKeyDown={onKeyDown}
        onWheel={userScrolls}
        onPointerDown={userScrolls}
        onTouchStart={userScrolls}
        style={mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined}
        className="relative flex scroll-px-10 gap-1 overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((t) => {
          const selected = t.id === active
          return (
            <button
              key={t.id}
              role="tab"
              aria-selected={selected}
              onClick={() => onChange(t.id)}
              // the browser scrolls a focused tab only partly into view; show all of it, clear of the arrows
              onFocus={(e) => scrollerRef.current && reveal(scrollerRef.current, e.currentTarget)}
              className={cn(
                'relative h-10 shrink-0 whitespace-nowrap px-3 text-sm font-medium transition-colors',
                selected ? 'text-primary' : 'text-text-muted hover:text-text',
              )}
            >
              {t.label}
              {selected && <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-brand" />}
            </button>
          )
        })}
      </div>
      {edges.left && <ScrollArrow side="left" onClick={() => scrollByPage(-1)} />}
      {edges.right && <ScrollArrow side="right" onClick={() => scrollByPage(1)} />}
    </div>
  )
}

/** Scroll the row (never the page) so `tab` is fully visible, clear of an arrow when the row overflows. */
function reveal(el: HTMLElement, tab: HTMLElement) {
  const pad = el.scrollWidth > el.clientWidth + EDGE ? 40 : 0
  if (tab.offsetLeft - pad < el.scrollLeft) el.scrollLeft = tab.offsetLeft - pad
  else if (tab.offsetLeft + tab.offsetWidth + pad > el.scrollLeft + el.clientWidth)
    el.scrollLeft = tab.offsetLeft + tab.offsetWidth + pad - el.clientWidth
}

/** A mouse aid only: keyboard users move through the tabs themselves, so it is out of the Tab order. */
function ScrollArrow({ side, onClick }: { side: 'left' | 'right'; onClick: () => void }) {
  const Icon = side === 'left' ? ChevronLeft : ChevronRight
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-hidden
      data-tabs-arrow={side}
      onClick={onClick}
      className={cn(
        'absolute top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-surface text-text-muted shadow-[var(--shadow-1)] transition-colors hover:text-text print:hidden',
        side === 'left' ? 'left-0' : 'right-0',
      )}
    >
      <Icon className="size-4" />
    </button>
  )
}
