import { ApiError } from '@/lib/api'

/** The blockers in a ROUTE_ARCHIVE_BLOCKED refusal, as the server wrote them; null for any other error. */
export function archiveBlockersOf(e: unknown): string[] | null {
  if (!(e instanceof ApiError) || e.code !== 'ROUTE_ARCHIVE_BLOCKED') return null
  const body = e.body as { blockers?: unknown } | undefined
  return Array.isArray(body?.blockers) ? body.blockers.filter((b): b is string => typeof b === 'string') : []
}
