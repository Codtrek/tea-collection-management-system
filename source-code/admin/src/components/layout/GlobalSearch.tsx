import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Loader2, Search } from 'lucide-react'
import { useAnchoredStyle } from '@/components/ui/anchored'
import { useDebounced } from '@/hooks/useDebounced'
import * as searchService from '@/services/search'
import { HiddenNote, SearchGroups } from '@/features/search/SearchGroups'
import { SEARCH_MIN } from '@/features/search/types'

/*
  The header's search box. From 2 characters it searches as you type (debounced ~300 ms) and
  shows up to 5 per group the user's role may view; Enter or "See all results" opens /search.
  The dropdown renders through a portal (anchored.ts) so the map and sticky bars never cover it.
*/
export function GlobalSearch() {
  const navigate = useNavigate()
  const location = useLocation()
  const [query, setQuery] = useState('')
  const [focused, setFocused] = useState(false)
  // closed by a pick / Escape / a click outside; typing opens it again
  const [dismissed, setDismissed] = useState(false)
  const boxRef = useRef<HTMLFormElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const panelId = useId()

  const term = query.trim()
  const debounced = useDebounced(term, 300)
  const ready = debounced.length >= SEARCH_MIN
  const open = focused && !dismissed && term.length > 0
  const { style, container } = useAnchoredStyle(boxRef, open, { matchWidth: true, gap: 4, estimatedHeight: 420 })

  const { data, isFetching } = useQuery({
    queryKey: ['search', debounced],
    queryFn: () => searchService.search(debounced),
    enabled: ready,
    staleTime: 30_000,
  })

  // a click outside the box and the panel closes it
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (boxRef.current?.contains(t) || panelRef.current?.contains(t)) return
      setFocused(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  // going somewhere closes it (derived from the location: no effect needed)
  const [path, setPath] = useState(location.pathname + location.search)
  if (path !== location.pathname + location.search) {
    setPath(location.pathname + location.search)
    setFocused(false)
  }

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (term.length >= SEARCH_MIN) {
      setDismissed(true)
      navigate(`/search?q=${encodeURIComponent(term)}`)
    }
  }

  const total = data?.groups.reduce((s, g) => s + g.total, 0) ?? 0
  const fresh = data?.query === debounced

  return (
    <form ref={boxRef} onSubmit={submit} className="relative max-w-md flex-1" role="search">
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-text-muted" />
      <input
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setDismissed(false)
        }}
        onFocus={() => setFocused(true)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setDismissed(true)
        }}
        placeholder="Search employees, estates, collections…"
        aria-label="Global search"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        autoComplete="off"
        className="h-10 w-full rounded-[var(--radius-sm)] border border-border bg-surface-sunken pl-9 pr-3 text-sm text-text placeholder:text-text-muted focus:border-primary focus:bg-surface focus:outline-none"
      />
      {open &&
        container &&
        createPortal(
          <div
            ref={panelRef}
            id={panelId}
            role="region"
            aria-label="Search results"
            style={style}
            className="overflow-y-auto rounded-[var(--radius-lg)] border border-border bg-surface-sunken p-3 shadow-[var(--shadow-3)]"
          >
            {term.length < SEARCH_MIN ? (
              <p className="px-1 py-2 text-sm text-text-muted">Type at least {SEARCH_MIN} characters.</p>
            ) : !fresh ? (
              <p className="flex items-center gap-2 px-1 py-2 text-sm text-text-muted">
                <Loader2 className="size-4 animate-spin" aria-hidden /> Searching…
              </p>
            ) : (
              <div className="flex flex-col gap-3">
                {total === 0 ? (
                  <p className="px-1 py-2 text-sm text-text-muted">
                    No results for &ldquo;{debounced}&rdquo;. Names, IDs and references are searched — not NIC, phone or bank numbers.
                  </p>
                ) : (
                  <SearchGroups groups={data.groups} onPick={() => setDismissed(true)} />
                )}
                <HiddenNote hidden={data.hidden} />
                <div className="flex items-center justify-between gap-2 border-t border-border px-1 pt-2">
                  <Link
                    to={`/search?q=${encodeURIComponent(debounced)}`}
                    onClick={() => setDismissed(true)}
                    className="text-[13px] font-medium text-primary hover:underline"
                  >
                    See all results
                  </Link>
                  {isFetching && <Loader2 className="size-4 animate-spin text-text-muted" aria-hidden />}
                </div>
              </div>
            )}
          </div>,
          container,
        )}
    </form>
  )
}
