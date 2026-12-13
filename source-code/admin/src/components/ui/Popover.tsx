import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/lib/cn'
import { useAnchoredStyle } from './anchored'

interface PopoverProps {
  trigger: (open: boolean) => ReactNode
  children: (close: () => void) => ReactNode
  align?: 'left' | 'right'
  panelClassName?: string
}

/**
 * Click-outside + Esc dismissable dropdown (header menus, row menus, info popovers). The panel
 * renders through a portal at the body (anchored.ts), so no overflow, sticky header or map can
 * clip or cover it.
 */
export function Popover({ trigger, children, align = 'right', panelClassName }: PopoverProps) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const { style, container } = useAnchoredStyle(ref, open, { align, estimatedHeight: 320 })

  useEffect(() => {
    if (!open) return
    const onClick = (e: MouseEvent) => {
      const t = e.target as Node
      if (ref.current?.contains(t) || panelRef.current?.contains(t)) return
      setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex items-center" aria-expanded={open}>
        {trigger(open)}
      </button>
      {open &&
        container &&
        createPortal(
          <div
            ref={panelRef}
            style={style}
            className={cn(
              'animate-fade-up overflow-y-auto rounded-[var(--radius-lg)] border border-border bg-surface shadow-[var(--shadow-3)]',
              panelClassName,
            )}
          >
            {children(() => setOpen(false))}
          </div>,
          container,
        )}
    </div>
  )
}
