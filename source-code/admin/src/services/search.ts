import { apiFetch } from '@/lib/api'
import type { SearchResponse } from '@/features/search/types'

/** The header's global search: names, IDs and references only, grouped by what the role may view. */
export function search(q: string): Promise<SearchResponse> {
  return apiFetch<SearchResponse>(`/search?q=${encodeURIComponent(q.trim())}`)
}
