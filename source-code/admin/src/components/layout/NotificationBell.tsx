import { useNavigate } from 'react-router-dom'
import { Bell, BellOff } from 'lucide-react'
import { Popover } from '@/components/ui/Popover'
import { Skeleton } from '@/components/ui/Skeleton'
import { useAuth } from '@/context/AuthContext'
import { inboxLink, unreadBadge } from '@/features/notifications/inbox-links'
import { useInboxPage, useMarkRead, useUnreadCount } from '@/features/notifications/inbox-queries'
import type { InboxItem } from '@/services/inbox'
import { NotificationCard } from './NotificationCard'

const LATEST = 5

/* The header bell: unread count (refreshed every 60 s while the tab is visible) and the latest items. */
export function NotificationBell() {
  const { data: unread = 0 } = useUnreadCount()
  const badge = unreadBadge(unread)

  return (
    <Popover
      panelClassName="w-96"
      trigger={() => (
        <span
          aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
          className="relative flex size-10 items-center justify-center rounded-[var(--radius-sm)] text-text-muted hover:bg-surface-hover hover:text-text"
        >
          <Bell className="size-5" strokeWidth={1.5} />
          {badge && (
            <span
              aria-hidden="true"
              className="tabular absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold leading-none text-white"
            >
              {badge}
            </span>
          )}
        </span>
      )}
    >
      {(close) => <BellPanel unread={unread} close={close} />}
    </Popover>
  )
}

/* Mounted only while the dropdown is open, so the latest items are fetched on open, not on every page. */
function BellPanel({ unread, close }: { unread: number; close: () => void }) {
  const navigate = useNavigate()
  const { can } = useAuth()
  const { data, isPending, isError, refetch } = useInboxPage(false, 1)
  const markRead = useMarkRead()
  const latest = data?.items.slice(0, LATEST) ?? []

  const open = (n: InboxItem) => {
    if (!n.read) markRead.mutate(n.id)
    const href = inboxLink(n.ref, can)
    if (href) {
      close()
      navigate(href)
    }
  }

  return (
    <div>
      <div className="flex items-baseline justify-between border-b border-border px-4 py-3">
        <p className="text-sm font-semibold text-text-heading">Notifications</p>
        {unread > 0 && <p className="tabular text-xs text-text-muted">{unread} unread</p>}
      </div>

      {isPending ? (
        <div className="space-y-3 px-4 py-4" aria-label="Loading notifications">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      ) : isError ? (
        <div className="px-6 py-8 text-center">
          <p className="text-sm text-text">Couldn&apos;t load notifications.</p>
          <button type="button" onClick={() => void refetch()} className="mt-2 text-sm font-medium text-primary hover:underline">
            Try again
          </button>
        </div>
      ) : latest.length === 0 ? (
        <div className="flex flex-col items-center px-6 py-8 text-center">
          <BellOff className="mb-2 size-5 text-text-muted" strokeWidth={1.5} />
          <p className="text-sm font-medium text-text">No notifications yet</p>
          <p className="mt-1 text-xs text-text-muted">Decisions on your requests, finished runs and holiday changes appear here.</p>
        </div>
      ) : (
        <ul className="divide-y divide-border">
          {latest.map((n) => (
            <li key={n.id}>
              <NotificationCard n={n} onClick={() => open(n)} linked={inboxLink(n.ref, can) !== null} />
            </li>
          ))}
        </ul>
      )}

      <button
        type="button"
        onClick={() => {
          close()
          navigate('/notifications')
        }}
        className="w-full border-t border-border py-2.5 text-center text-sm font-medium text-primary hover:bg-surface-hover"
      >
        See all
      </button>
    </div>
  )
}
