import { useNavigate, useSearchParams } from 'react-router-dom'
import { BellOff, CheckCheck, ChevronLeft, ChevronRight } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { NotificationCard } from '@/components/layout/NotificationCard'
import { EmptyState } from '@/components/data/EmptyState'
import { ErrorState } from '@/components/data/ErrorState'
import { Button } from '@/components/ui/Button'
import { Skeleton } from '@/components/ui/Skeleton'
import { Tabs } from '@/components/ui/Tabs'
import { useToast } from '@/components/ui/Toast'
import { useAuth } from '@/context/AuthContext'
import type { InboxItem } from '@/services/inbox'
import { inboxLink } from './inbox-links'
import { useInboxPage, useMarkAllRead, useMarkRead } from './inbox-queries'

/*
  Notification Center (global-cross-cutting §3): things that happened to you. Decisions on your
  requests, finished payroll/settlement runs and holiday changes. Open work (approvals waiting,
  payroll due) stays in the dashboard's "Needs your action" queue and never appears here too.
  Filter and page live in the URL, so back/refresh keep them.
*/
export function NotificationCenterPage() {
  const navigate = useNavigate()
  const { can } = useAuth()
  const { toast } = useToast()
  const [params, setParams] = useSearchParams()
  const unreadOnly = params.get('show') === 'unread'
  const page = Math.max(1, Number(params.get('page')) || 1)
  const set = (next: { unreadOnly?: boolean; page?: number }) => {
    const u = next.unreadOnly ?? unreadOnly
    const p = next.page ?? 1
    const q = new URLSearchParams()
    if (u) q.set('show', 'unread')
    if (p > 1) q.set('page', String(p))
    setParams(q, { replace: true })
  }

  const { data, isPending, isError, refetch } = useInboxPage(unreadOnly, page)
  const markRead = useMarkRead()
  const markAll = useMarkAllRead()

  const open = (n: InboxItem) => {
    if (!n.read) markRead.mutate(n.id)
    const href = inboxLink(n.ref, can)
    if (href) navigate(href)
  }

  const pageCount = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1
  const unread = data?.unread ?? 0

  return (
    <div className="space-y-4">
      <PageHeader
        title="Notifications"
        breadcrumb={[{ label: 'Home', to: '/dashboard' }, { label: 'Notifications' }]}
        actions={
          <Button
            variant="secondary"
            size="sm"
            disabled={unread === 0 || markAll.isPending}
            onClick={() =>
              markAll.mutate(undefined, {
                onSuccess: () => toast('All notifications marked as read'),
                onError: (err) => toast(err instanceof Error ? err.message : 'Could not mark them as read', 'danger'),
              })
            }
          >
            <CheckCheck className="size-4" /> Mark all as read
          </Button>
        }
      />

      <Tabs
        tabs={[
          { id: 'all', label: 'All' },
          { id: 'unread', label: unread > 0 ? `Unread (${unread})` : 'Unread' },
        ]}
        active={unreadOnly ? 'unread' : 'all'}
        onChange={(id) => set({ unreadOnly: id === 'unread' })}
      />

      {isPending ? (
        <div className="space-y-4 rounded-[var(--radius-lg)] border border-border bg-surface p-4" aria-label="Loading notifications">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : isError ? (
        <ErrorState title="Notifications couldn't be loaded" onRetry={() => void refetch()} />
      ) : data.items.length === 0 ? (
        unreadOnly && data.total === 0 && page === 1 ? (
          <EmptyState
            icon={<CheckCheck className="size-6" strokeWidth={1.5} />}
            title="You're all caught up"
            description="No unread notifications. Everything here has been read."
            action={
              <Button variant="secondary" size="sm" onClick={() => set({ unreadOnly: false })}>
                Show all
              </Button>
            }
          />
        ) : page > 1 ? (
          <EmptyState title="Nothing on this page" action={<Button variant="secondary" size="sm" onClick={() => set({ page: 1 })}>Back to the first page</Button>} />
        ) : (
          <EmptyState
            icon={<BellOff className="size-6" strokeWidth={1.5} />}
            title="No notifications yet"
            description="Decisions on requests you made, finished payroll and settlement runs, and holiday changes will appear here. Items are kept for 90 days."
          />
        )
      ) : (
        <>
          <ul className="divide-y divide-border overflow-hidden rounded-[var(--radius-lg)] border border-border bg-surface">
            {data.items.map((n) => (
              <li key={n.id}>
                <NotificationCard n={n} onClick={() => open(n)} showBody linked={inboxLink(n.ref, can) !== null} />
              </li>
            ))}
          </ul>
          <div className="flex items-center justify-between gap-2 text-sm text-text-muted">
            <span>Items are kept for 90 days.</span>
            {pageCount > 1 && (
              <span className="flex items-center gap-2">
                <span className="tabular">
                  Page {data.page} of {pageCount}
                </span>
                <Button size="sm" variant="secondary" onClick={() => set({ page: page - 1 })} disabled={page <= 1} aria-label="Previous page">
                  <ChevronLeft className="size-4" />
                </Button>
                <Button size="sm" variant="secondary" onClick={() => set({ page: page + 1 })} disabled={page >= pageCount} aria-label="Next page">
                  <ChevronRight className="size-4" />
                </Button>
              </span>
            )}
          </div>
        </>
      )}
    </div>
  )
}
