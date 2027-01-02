import type { ItemOpenRequests, SupplyItem, SupplyItemKind } from './types'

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

/**
 * #192 PR 2 — what a new request may name: the active items, fertilizer first, then beneficiary
 * items, each group by name (the Select has no groups, so beneficiary items say so in the label).
 */
export function requestItemOptions(items: SupplyItem[] | undefined): { value: string; label: string }[] {
  const active = (items ?? []).filter((i) => i.active)
  const kindFirst = (i: SupplyItem) => (i.kind === 'Fertilizer' ? 0 : 1)
  return itemPickerOptions(active).sort((a, b) => {
    const ia = active.find((i) => i.name === a.value)!
    const ib = active.find((i) => i.name === b.value)!
    return kindFirst(ia) - kindFirst(ib) || a.value.localeCompare(b.value)
  })
}

/** "Fertilizer", or "Beneficiary item · Rice": the hint under an item picker. */
export function itemKindLabel(i: Pick<SupplyItem, 'kind' | 'category'>): string {
  return i.kind === 'Beneficiary' ? `Beneficiary item${i.category ? ` · ${i.category}` : ''}` : 'Fertilizer'
}

/**
 * The unit-cost hint on Incoming stock: how the Expense report counts what was paid.
 * The report (backend reports/finance-rules.ts) puts every costed stock-in, fertilizer and
 * beneficiary items alike, in one group named after fertilizer stock; a beneficiary item's
 * line there is "Rice: N kg × Rs X", so the hint says that rather than calling it fertilizer.
 */
export function unitCostHint(kind: SupplyItemKind | null | undefined): string {
  return kind === 'Beneficiary'
    ? 'What the factory paid. The Expense report counts it with the stock bought, in the same group as fertilizer stock.'
    : 'What the factory paid. Counted as a fertilizer stock purchase on the Expense report.'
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

const requests = (n: number) => (n === 1 ? '1 request' : `${n} requests`)

/**
 * #192 PR 2 — what deactivating an item means for its open requests, shown before confirming.
 * Waiting requests can then only be rejected; approved ones still go out at their approved price.
 */
export function deactivateSummary(c: ItemOpenRequests): string[] {
  const lines: string[] = []
  if (c.waiting > 0) {
    lines.push(
      `${requests(c.waiting)} ${c.waiting === 1 ? 'is' : 'are'} waiting for a decision: ${c.waiting === 1 ? 'it' : 'they'} can’t be approved while ${c.item} is inactive (${c.waiting === 1 ? 'it' : 'they'} can still be rejected).`,
    )
  }
  if (c.inProgress > 0) {
    lines.push(
      `${c.inProgress === 1 ? '1 approved request' : `${c.inProgress} approved requests`} will still be delivered at ${c.inProgress === 1 ? 'its' : 'their'} approved price.`,
    )
  }
  return lines.length ? lines : ['No open requests.']
}

