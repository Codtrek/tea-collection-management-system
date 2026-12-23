import { apiFetch } from '@/lib/api'

/** One portal inbox item, as GET /notifications sends it (backend inbox/inbox.service.ts PublicInboxItem). */
export interface InboxItem {
  id: number
  type: string
  title: string
  body: string
  read: boolean
  createdAt: string
  ref: { type: string; key: string } | null
}

export interface InboxPage {
  items: InboxItem[]
  total: number
  unread: number
  page: number
  pageSize: number
}

/*
  Every call here is a GET or a mark-read POST. None of them counts as activity for the idle
  session: only sign-in and POST /auth/activity (sent by IdleWatcher on real input) extend it.
*/
export const inboxService = {
  list: (opts: { unreadOnly?: boolean; page?: number } = {}) => {
    const q = new URLSearchParams()
    if (opts.unreadOnly) q.set('unread', 'true')
    if (opts.page && opts.page > 1) q.set('page', String(opts.page))
    const qs = q.toString()
    return apiFetch<InboxPage>(`/notifications${qs ? `?${qs}` : ''}`)
  },
  unreadCount: () => apiFetch<{ unread: number }>('/notifications/unread-count'),
  markRead: (id: number) => apiFetch<InboxItem>(`/notifications/${id}/read`, { method: 'POST' }),
  markAllRead: () => apiFetch<void>('/notifications/read-all', { method: 'POST' }),
}
