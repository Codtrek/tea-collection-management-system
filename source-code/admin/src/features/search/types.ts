/** GET /search — mirrors backend/src/search/search-rules.ts. */
export type SearchGroupKey = 'employees' | 'estates' | 'collections' | 'fertilizerRequests'

export interface SearchItem {
  id: string
  title: string
  meta: string
  href: string
}

export interface SearchGroup {
  key: SearchGroupKey
  label: string
  /** every match, not just the ones shown */
  total: number
  items: SearchItem[]
  viewAllHref: string
}

export interface SearchResponse {
  query: string
  groups: SearchGroup[]
  /** groups the user's role can't see */
  hidden: SearchGroupKey[]
}

export const SEARCH_MIN = 2

export const GROUP_LABELS: Record<SearchGroupKey, string> = {
  employees: 'Employees',
  estates: 'Estates & owners',
  collections: 'Collection records',
  fertilizerRequests: 'Fertilizer requests',
}
