import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, Package, Plus, Search } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { DataTable, type Column } from '@/components/data/DataTable'
import { EmptyState } from '@/components/data/EmptyState'
import { ErrorState } from '@/components/data/ErrorState'
import { Button } from '@/components/ui/Button'
import { LightConfirmModal } from '@/components/patterns/LightConfirmModal'
import { Drawer } from '@/components/ui/Drawer'
import { Input } from '@/components/ui/Input'
import { Select } from '@/components/ui/Select'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { Textarea } from '@/components/ui/Textarea'
import { useToast } from '@/components/ui/Toast'
import { useAuth } from '@/context/AuthContext'
import { ApiError } from '@/lib/api'
import * as fertilizerService from '@/services/fertilizer'
import {
  deactivateSummary,
  DEFAULT_ITEM_FILTERS,
  filterItems,
  isFiltered,
  itemBody,
  itemDraftProblems,
  type ItemDraft,
  type ItemFilters,
} from './items-logic'
import { BENEFICIARY_CATEGORIES, type SupplyItem, type SupplyItemKind } from './types'

/*
  Fertilizer → Items (#192): the factory's own list of fertilizer and beneficiary items (rice,
  food…). A new batch or price picks from the active items. Items are never deleted: deactivating
  one hides it from new batches and prices, and every old record keeps its name. Once a batch,
  price or request uses an item, its name and kind are fixed (the server says so if you try).
  Changing the list needs `fertilizer: edit`; everyone with fertilizer view can read it.
*/

type Draft = ItemDraft

const EMPTY: Draft = { id: null, name: '', kind: 'Fertilizer', category: '', description: '', unit: 'kg' }

const draftOf = (i: SupplyItem): Draft => ({
  id: i.id,
  name: i.name,
  kind: i.kind,
  category: i.category ?? '',
  description: i.description ?? '',
  unit: i.unit,
})

export function ItemsPage() {
  const { can } = useAuth()
  const canEdit = can('fertilizer', 'edit')
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const [filters, setFilters] = useState<ItemFilters>(DEFAULT_ITEM_FILTERS)
  const set = (patch: Partial<ItemFilters>) => setFilters((f) => ({ ...f, ...patch }))
  const [draft, setDraft] = useState<Draft | null>(null)
  const [formError, setFormError] = useState<string | null>(null)

  const items = useQuery({ queryKey: ['fertilizer', 'items'], queryFn: fertilizerService.listItems })

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['fertilizer', 'items'] })
  const save = useMutation({
    mutationFn: (d: Draft) =>
      d.id === null ? fertilizerService.createItem(itemBody(d)) : fertilizerService.updateItem(d.id, itemBody(d)),
    onSuccess: (item, d) => {
      void refresh()
      toast(d.id === null ? `${item.name} added` : `${item.name} saved`)
      setDraft(null)
    },
    onError: (err) => setFormError(err instanceof ApiError ? err.message : 'Couldn’t save the item. Try again.'),
  })
  // #192 PR 2: deactivating asks first, with the item's open requests counted
  const [confirming, setConfirming] = useState<SupplyItem | null>(null)
  const openRequests = useQuery({
    queryKey: ['fertilizer', 'items', confirming?.id, 'open-requests'],
    queryFn: () => fertilizerService.itemOpenRequests(confirming!.id),
    enabled: confirming !== null,
    staleTime: 0,
  })
  const toggle = useMutation({
    mutationFn: (i: SupplyItem) => fertilizerService.updateItem(i.id, { active: !i.active }),
    onSuccess: (item) => {
      setConfirming(null)
      void refresh()
      toast(
        item.active
          ? `${item.name} reactivated`
          : `${item.name} deactivated: it can’t be picked for new batches or prices. Old records keep it.`,
      )
    },
    onError: (err) => toast(err instanceof ApiError ? err.message : 'Couldn’t change the item. Try again.', 'danger'),
  })

  const open = (d: Draft) => {
    setFormError(null)
    setDraft(d)
  }

  if (items.isPending) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="size-6 animate-spin text-text-muted" aria-hidden />
      </div>
    )
  }
  if (items.isError || !items.data) {
    return <ErrorState title="Couldn't load the items" onRetry={() => void items.refetch()} />
  }

  const rows = filterItems(items.data, filters)
  const filtered = isFiltered(filters)

  const columns: Column<SupplyItem>[] = [
    {
      key: 'name',
      header: 'Item',
      sortable: true,
      sortValue: (i) => i.name.toLowerCase(),
      render: (i) => (
        <div className="min-w-0">
          <span className="font-medium text-text">{i.name}</span>
          {i.description && <span className="block max-w-md truncate text-xs text-text-muted">{i.description}</span>}
        </div>
      ),
    },
    {
      key: 'kind',
      header: 'Kind',
      sortable: true,
      sortValue: (i) => i.kind,
      render: (i) => <StatusBadge tone={i.kind === 'Beneficiary' ? 'assigned' : 'neutral'}>{i.kind === 'Beneficiary' ? 'Beneficiary item' : 'Fertilizer'}</StatusBadge>,
    },
    { key: 'category', header: 'Category', render: (i) => i.category ?? <span className="text-text-muted">—</span> },
    { key: 'unit', header: 'Unit', render: (i) => i.unit },
    {
      key: 'status',
      header: 'Status',
      render: (i) => <StatusBadge tone={i.active ? 'success' : 'neutral'}>{i.active ? 'Active' : 'Inactive'}</StatusBadge>,
    },
  ]

  const d = draft
  const problems = d ? itemDraftProblems(d) : {}
  const nameError = problems.name
  const categoryError = problems.category

  return (
    <div>
      <PageHeader
        title="Items"
        breadcrumb={[{ label: 'Home', to: '/dashboard' }, { label: 'Fertilizer', to: '/fertilizer' }, { label: 'Items' }]}
        description="The fertilizer and beneficiary items this factory stocks and gives out. New batches and prices pick from the active items."
        actions={
          canEdit ? (
            <Button onClick={() => open(EMPTY)}>
              <Plus className="size-4" aria-hidden /> Add item
            </Button>
          ) : undefined
        }
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:flex lg:flex-wrap lg:items-end">
        <div className="sm:col-span-2 lg:w-72">
          <Input
            aria-label="Search items"
            placeholder="Search name or description…"
            leadingIcon={<Search className="size-4" />}
            value={filters.search}
            onChange={(e) => set({ search: e.target.value })}
          />
        </div>
        <div className="lg:w-44">
          <Select
            aria-label="Kind"
            value={filters.kind}
            onChange={(e) => set({ kind: e.target.value as '' | SupplyItemKind })}
            options={[
              { value: '', label: 'All kinds' },
              { value: 'Fertilizer', label: 'Fertilizer' },
              { value: 'Beneficiary', label: 'Beneficiary items' },
            ]}
          />
        </div>
        <div className="lg:w-44">
          <Select
            aria-label="Category"
            value={filters.category}
            onChange={(e) => set({ category: e.target.value })}
            options={[{ value: '', label: 'All categories' }, ...BENEFICIARY_CATEGORIES.map((c) => ({ value: c, label: c }))]}
          />
        </div>
        <div className="lg:w-40">
          <Select
            aria-label="Status"
            value={filters.status}
            onChange={(e) => set({ status: e.target.value as ItemFilters['status'] })}
            options={[
              { value: 'active', label: 'Active' },
              { value: 'inactive', label: 'Inactive' },
              { value: 'all', label: 'All' },
            ]}
          />
        </div>
        {filtered && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setFilters(DEFAULT_ITEM_FILTERS)}
          >
            Clear filters
          </Button>
        )}
      </div>

      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(i) => String(i.id)}
        defaultSort={{ key: 'name', direction: 'asc' }}
        onRowClick={canEdit ? (i) => open(draftOf(i)) : undefined}
        emptyState={
          <EmptyState
            icon={<Package className="size-6" strokeWidth={1.5} />}
            title={filtered ? 'No items match' : 'No items yet'}
            description={
              filtered
                ? 'Try another search or filter.'
                : canEdit
                  ? 'Add the fertilizer and beneficiary items this factory stocks. New batches and prices pick from this list.'
                  : 'Your Factory Officer adds the items this factory stocks.'
            }
            action={
              !filtered && canEdit ? (
                <Button onClick={() => open(EMPTY)}>
                  <Plus className="size-4" aria-hidden /> Add item
                </Button>
              ) : undefined
            }
          />
        }
        actions={
          canEdit
            ? (i) => (
                <div className="flex justify-end gap-1">
                  <Button size="sm" variant="secondary" onClick={() => open(draftOf(i))}>
                    Edit
                  </Button>
                  <Button size="sm" variant="ghost" loading={toggle.isPending && toggle.variables?.id === i.id} onClick={() => (i.active ? setConfirming(i) : toggle.mutate(i))}>
                    {i.active ? 'Deactivate' : 'Reactivate'}
                  </Button>
                </div>
              )
            : undefined
        }
      />

      <LightConfirmModal
        open={confirming !== null}
        onClose={() => setConfirming(null)}
        onConfirm={() => confirming && toggle.mutate(confirming)}
        title={`Deactivate ${confirming?.name ?? 'item'}?`}
        confirmLabel="Deactivate"
        tone="danger"
        loading={toggle.isPending}
        confirmDisabled={openRequests.isPending}
        message={
          <div className="flex flex-col gap-2" data-testid="deactivate-summary">
            <p>It can’t be picked for new batches, prices or requests. Old records keep it.</p>
            {openRequests.isPending ? (
              <p className="text-text-muted">Checking open requests…</p>
            ) : openRequests.isError || !openRequests.data ? (
              <p className="text-warning-fg">Couldn’t check its open requests.</p>
            ) : (
              deactivateSummary(openRequests.data).map((line) => <p key={line}>{line}</p>)
            )}
          </div>
        }
      />

      <Drawer
        open={d !== null}
        onClose={() => setDraft(null)}
        title={d?.id === null ? 'Add item' : `Edit ${items.data.find((i) => i.id === d?.id)?.name ?? 'item'}`}
        subtitle={d?.id === null ? undefined : 'An item already used by a batch, price or request keeps its name and kind.'}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setDraft(null)} disabled={save.isPending}>
              Cancel
            </Button>
            <Button loading={save.isPending} disabled={!!nameError || !!categoryError} onClick={() => d && save.mutate(d)}>
              {d?.id === null ? 'Add item' : 'Save'}
            </Button>
          </div>
        }
      >
        {d && (
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              if (!nameError && !categoryError) save.mutate(d)
            }}
          >
            {formError && (
              <p role="alert" className="rounded-[var(--radius-md)] border border-danger-fg/25 bg-danger-bg px-3 py-2 text-sm text-danger-fg">
                {formError}
              </p>
            )}
            <Input label="Name" maxLength={100} value={d.name} error={nameError} onChange={(e) => setDraft({ ...d, name: e.target.value })} />
            <Select
              label="Kind"
              value={d.kind}
              onChange={(e) => setDraft({ ...d, kind: e.target.value as SupplyItemKind, category: '' })}
              options={[
                { value: 'Fertilizer', label: 'Fertilizer' },
                { value: 'Beneficiary', label: 'Beneficiary item (rice, food…)' },
              ]}
            />
            {d.kind === 'Beneficiary' && (
              <Select
                label="Category"
                placeholder="Choose a category"
                value={d.category}
                error={categoryError}
                onChange={(e) => setDraft({ ...d, category: e.target.value })}
                options={BENEFICIARY_CATEGORIES.map((c) => ({ value: c, label: c }))}
              />
            )}
            <Select
              label="Counted in"
              value={d.unit}
              onChange={(e) => setDraft({ ...d, unit: e.target.value as 'kg' | 'bags' })}
              options={[
                { value: 'kg', label: 'kg' },
                { value: 'bags', label: 'bags' },
              ]}
            />
            <Textarea
              label="Description"
              hint="Optional, e.g. pack size or supplier."
              maxLength={1000}
              rows={3}
              value={d.description}
              onChange={(e) => setDraft({ ...d, description: e.target.value })}
            />
          </form>
        )}
      </Drawer>
    </div>
  )
}
