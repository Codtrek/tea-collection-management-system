import type { SupplyItem, SupplyItemKind } from './types'

/* #192 — the pure parts of Fertilizer → Items and of the item pickers, tested on their own. */

export type ItemStatusFilter = 'active' | 'inactive' | 'all'

export interface ItemFilters {
  search: string
  kind: '' | SupplyItemKind
  category: string
  status: ItemStatusFilter
}

export const DEFAULT_ITEM_FILTERS: ItemFilters = { search: '', kind: '', category: '', status: 'active' }

/** The rows the Items page shows for these filters (search matches the name or description). */
export function filterItems(items: SupplyItem[], f: ItemFilters): SupplyItem[] {
  const q = f.search.trim().toLowerCase()
  return items.filter(
    (i) =>
      (f.status === 'all' || (f.status === 'active') === i.active) &&
      (!f.kind || i.kind === f.kind) &&
      (!f.category || i.category === f.category) &&
      (!q || i.name.toLowerCase().includes(q) || (i.description ?? '').toLowerCase().includes(q)),
  )
}

export const isFiltered = (f: ItemFilters) => Boolean(f.search.trim() || f.kind || f.category || f.status !== 'active')

/** What a new batch or price may name: the active items, by name; beneficiary items say so. */
export function itemPickerOptions(items: SupplyItem[] | undefined): { value: string; label: string }[] {
  return (items ?? [])
    .filter((i) => i.active)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((i) => ({ value: i.name, label: i.kind === 'Beneficiary' ? `${i.name} (beneficiary item)` : i.name }))
}

export interface ItemDraft {
  id: number | null
  name: string
  kind: SupplyItemKind
  category: string
  description: string
  unit: 'kg' | 'bags'
}

/** The form's own checks; the server checks the same and more (duplicates, an item in use). */
export function itemDraftProblems(d: ItemDraft): { name?: string; category?: string } {
  return {
    name: d.name.trim() ? undefined : 'Name the item',
    category: d.kind === 'Beneficiary' && !d.category ? 'Choose a category' : undefined,
  }
}

/** The body sent for a draft: a fertilizer item has no category; empty text is sent as null. */
export function itemBody(d: ItemDraft) {
  return {
    name: d.name.trim(),
    kind: d.kind,
    category: d.kind === 'Beneficiary' ? d.category : null,
    description: d.description.trim() || null,
    unit: d.unit,
  }
}
