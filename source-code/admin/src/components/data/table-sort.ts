export type SortDirection = 'asc' | 'desc' | null

/**
 * One click on a sortable header: asc → desc → off, and back to the first page. With a server
 * sort, its handler goes back to the first page itself in the same URL update: calling the
 * server page handler as well would write the old sort back over it (bug hunt #288, #4).
 */
export function sortStep(
  sort: { key: string; direction: SortDirection },
  key: string,
  mode: { serverSort: boolean; serverPage: boolean },
): { next: { key: string; direction: SortDirection }; resetLocalPage: boolean; callPageChange: boolean } {
  const next: { key: string; direction: SortDirection } =
    sort.key !== key ? { key, direction: 'asc' } : sort.direction === 'asc' ? { key, direction: 'desc' } : { key: '', direction: null }
  if (mode.serverSort) return { next, resetLocalPage: !mode.serverPage, callPageChange: false }
  return { next, resetLocalPage: false, callPageChange: true }
}
