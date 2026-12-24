import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { inboxService } from '@/services/inbox'

/*
  How the inbox keeps itself fresh. Every 60 s while the tab is visible, and never while it's
  hidden (refetchIntervalInBackground: false; switching back refetches once). These are plain GETs:
  they don't count as activity, so an open tab never keeps an idle session alive.
*/
export const INBOX_REFRESH = {
  refetchInterval: 60_000,
  refetchIntervalInBackground: false,
  refetchOnWindowFocus: true,
} as const

export const inboxKeys = {
  all: ['inbox'] as const,
  count: ['inbox', 'count'] as const,
  list: (unreadOnly: boolean, page: number) => ['inbox', 'list', { unreadOnly, page }] as const,
}

export function useUnreadCount() {
  return useQuery({
    queryKey: inboxKeys.count,
    queryFn: inboxService.unreadCount,
    select: (r) => r.unread,
    ...INBOX_REFRESH,
  })
}

export function useInboxPage(unreadOnly: boolean, page: number) {
  return useQuery({
    queryKey: inboxKeys.list(unreadOnly, page),
    queryFn: () => inboxService.list({ unreadOnly, page }),
    placeholderData: keepPreviousData,
    ...INBOX_REFRESH,
  })
}

export function useMarkRead() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: inboxService.markRead,
    onSuccess: () => void qc.invalidateQueries({ queryKey: inboxKeys.all }),
  })
}

export function useMarkAllRead() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: inboxService.markAllRead,
    onSuccess: () => void qc.invalidateQueries({ queryKey: inboxKeys.all }),
  })
}
