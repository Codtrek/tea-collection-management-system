import { Link } from 'react-router-dom'
import { ClipboardList, Leaf, Sprout, Users, Wallet } from 'lucide-react'
import { cn } from '@/lib/cn'
import { GROUP_LABELS, type SearchGroup, type SearchGroupKey } from './types'

/** groups whose title is a reference (DEMO-00012, FR-2026-0003) */
const REFERENCE_GROUPS = new Set<SearchGroupKey>(['collections', 'fertilizerRequests'])

const ICONS: Record<SearchGroupKey, typeof Users> = {
  employees: Users,
  estates: Wallet,
  collections: Leaf,
  fertilizerRequests: Sprout,
}

/** The result groups — the same rows in the header's dropdown and on the results page. */
export function SearchGroups({ groups, onPick }: { groups: SearchGroup[]; onPick?: () => void }) {
  return (
    <div className="flex flex-col gap-4">
      {groups
        .filter((g) => g.total > 0)
        .map((g) => {
          const Icon = ICONS[g.key] ?? ClipboardList
          return (
            <section key={g.key} aria-label={g.label}>
              <div className="mb-1 flex items-baseline justify-between gap-2 px-1">
                <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">{g.label}</p>
                {g.total > g.items.length && (
                  <Link to={g.viewAllHref} onClick={onPick} className="text-xs font-medium text-primary hover:underline">
                    View all ({g.total})
                  </Link>
                )}
              </div>
              <ul className="divide-y divide-border rounded-[var(--radius-md)] border border-border bg-surface">
                {g.items.map((r) => (
                  <li key={r.id}>
                    <Link to={r.href} onClick={onPick} className="flex items-center gap-3 px-3 py-2.5 hover:bg-surface-hover focus-visible:bg-surface-hover">
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-sm)] bg-brand-soft text-primary">
                        <Icon className="size-4" strokeWidth={1.5} aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        {/* references read as IDs; names don't */}
                        <span className={cn('block truncate text-sm font-medium text-text', REFERENCE_GROUPS.has(g.key) && 'id')}>{r.title}</span>
                        <span className="block truncate text-xs text-text-muted">{r.meta}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )
        })}
    </div>
  )
}

/** "You don't have access to: …" — groups the role can't search, so an empty result isn't misread. */
export function HiddenNote({ hidden }: { hidden: SearchGroupKey[] }) {
  if (hidden.length === 0) return null
  return (
    <p className="text-xs text-text-muted">
      Not searched (your role can&rsquo;t view them): {hidden.map((k) => GROUP_LABELS[k]).join(', ')}.
    </p>
  )
}
