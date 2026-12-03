import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Loader2, Search as SearchIcon } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { EmptyState } from '@/components/data/EmptyState'
import { ErrorState } from '@/components/data/ErrorState'
import * as searchService from '@/services/search'
import { HiddenNote, SearchGroups } from './SearchGroups'
import { SEARCH_MIN } from './types'

/*
  Global search results (GET /search): names, employee IDs, estate / owner names and request /
  collection references — never NIC, phone or bank numbers. Each group appears only when the
  user's role can view that module; up to 5 per group, "View all" opens the module's own list,
  filtered.
*/
export function SearchResultsPage() {
  const [params] = useSearchParams()
  const query = (params.get('q') ?? '').trim()
  const enough = query.length >= SEARCH_MIN

  const { data, isPending, isError, refetch } = useQuery({
    queryKey: ['search', query],
    queryFn: () => searchService.search(query),
    enabled: enough,
    staleTime: 30_000,
  })

  const total = data?.groups.reduce((s, g) => s + g.total, 0) ?? 0
  const withMatches = data?.groups.filter((g) => g.total > 0).length ?? 0

  return (
    <div>
      <PageHeader
        title={query ? `Results for "${query}"` : 'Search'}
        breadcrumb={[{ label: 'Home', to: '/dashboard' }, { label: 'Search' }]}
        description={
          enough && data && total > 0 ? `${total} match${total === 1 ? '' : 'es'} in ${withMatches} module${withMatches === 1 ? '' : 's'}` : undefined
        }
      />

      {!enough ? (
        <EmptyState
          icon={<SearchIcon className="size-6" strokeWidth={1.5} />}
          title={`Type at least ${SEARCH_MIN} characters`}
          description="Search by name, employee ID, estate or owner name, or a collection / request reference."
        />
      ) : isPending ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="size-6 animate-spin text-text-muted" aria-hidden />
        </div>
      ) : isError || !data ? (
        <ErrorState title="Couldn't search" onRetry={() => void refetch()} />
      ) : (
        <div className="flex flex-col gap-4">
          {total === 0 ? (
            <EmptyState
              icon={<SearchIcon className="size-6" strokeWidth={1.5} />}
              title={`No results for "${query}"`}
              description="Search by name, employee ID, estate or owner name, or a collection / request reference. NIC, phone and bank numbers aren't searchable."
              action={
                <Link to="/dashboard" className="text-[13px] font-medium text-primary hover:underline">
                  Back to the dashboard
                </Link>
              }
            />
          ) : (
            <SearchGroups groups={data.groups} />
          )}
          <HiddenNote hidden={data.hidden} />
        </div>
      )}
    </div>
  )
}
