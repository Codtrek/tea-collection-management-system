import { describe, expect, it } from 'vitest'
import {
  deactivateSummary,
  DEFAULT_ITEM_FILTERS,
  filterItems,
  isFiltered,
  itemBody,
  itemDraftProblems,
  unitCostHint,
  itemKindLabel,
  itemPickerOptions,
  requestItemOptions,
  type ItemDraft,
} from './items-logic'
import type { SupplyItem } from './types'

const item = (over: Partial<SupplyItem>): SupplyItem => ({
  id: 1,
  name: 'Urea Fertilizer',
  kind: 'Fertilizer',
  category: null,
  description: null,
  unit: 'kg',
  active: true,
  createdBy: 'seed',
  createdAt: null,
  updatedAt: null,
  ...over,
})

const items: SupplyItem[] = [
  item({}),
  item({ id: 2, name: 'Rice', kind: 'Beneficiary', category: 'Rice', unit: 'bags', description: '25 kg bags' }),
  item({ id: 3, name: 'Dhal', kind: 'Beneficiary', category: 'Food' }),
  item({ id: 4, name: 'Old Mix', active: false }),
]
const names = (rows: SupplyItem[]) => rows.map((r) => r.name)

describe('Items page filters (#192)', () => {
  it('shows the active items by default', () => {
    expect(names(filterItems(items, DEFAULT_ITEM_FILTERS))).toEqual(['Urea Fertilizer', 'Rice', 'Dhal'])
    expect(isFiltered(DEFAULT_ITEM_FILTERS)).toBe(false)
  })

  it('filters by kind, category and status, and searches the name and description', () => {
    expect(names(filterItems(items, { ...DEFAULT_ITEM_FILTERS, kind: 'Beneficiary' }))).toEqual(['Rice', 'Dhal'])
    expect(names(filterItems(items, { ...DEFAULT_ITEM_FILTERS, category: 'Food' }))).toEqual(['Dhal'])
    expect(names(filterItems(items, { ...DEFAULT_ITEM_FILTERS, status: 'inactive' }))).toEqual(['Old Mix'])
    expect(names(filterItems(items, { ...DEFAULT_ITEM_FILTERS, status: 'all' }))).toHaveLength(4)
    expect(names(filterItems(items, { ...DEFAULT_ITEM_FILTERS, search: ' 25 KG ' }))).toEqual(['Rice'])
    expect(isFiltered({ ...DEFAULT_ITEM_FILTERS, search: 'x' })).toBe(true)
  })
})

describe('item pickers (new batch, new price)', () => {
  it('offer only active items, by name, and mark beneficiary items', () => {
    expect(itemPickerOptions(items)).toEqual([
      { value: 'Dhal', label: 'Dhal (beneficiary item)' },
      { value: 'Rice', label: 'Rice (beneficiary item)' },
      { value: 'Urea Fertilizer', label: 'Urea Fertilizer' },
    ])
  })

  it('offer nothing while the list is loading or empty', () => {
    expect(itemPickerOptions(undefined)).toEqual([])
    expect(itemPickerOptions([])).toEqual([])
  })
})

describe('the add/edit form', () => {
  const draft = (over: Partial<ItemDraft>): ItemDraft => ({
    id: null,
    name: 'Sugar',
    kind: 'Beneficiary',
    category: 'Food',
    description: '',
    unit: 'kg',
    ...over,
  })

  it('needs a name, and a category for a beneficiary item only', () => {
    expect(itemDraftProblems(draft({}))).toEqual({ name: undefined, category: undefined })
    expect(itemDraftProblems(draft({ name: '  ' })).name).toBe('Name the item')
    expect(itemDraftProblems(draft({ category: '' })).category).toBe('Choose a category')
    expect(itemDraftProblems(draft({ kind: 'Fertilizer', category: '' })).category).toBeUndefined()
  })

  it('sends a fertilizer item without a category, and empty text as null', () => {
    expect(itemBody(draft({ name: ' TSP ', kind: 'Fertilizer', category: 'Food', description: '  ' }))).toEqual({
      name: 'TSP',
      kind: 'Fertilizer',
      category: null,
      description: null,
      unit: 'kg',
    })
    expect(itemBody(draft({ description: ' 1 kg packs ' }))).toMatchObject({ category: 'Food', description: '1 kg packs' })
  })
})

describe('#192 PR 2 — the request form\'s item picker', () => {
  it('lists active items only, fertilizer first, then beneficiary items, each by name', () => {
    const items = [
      item({ id: 1, name: 'Urea Fertilizer' }),
      item({ id: 2, name: 'Rice', kind: 'Beneficiary', category: 'Rice' }),
      item({ id: 3, name: 'Dolomite' }),
      item({ id: 4, name: 'Dhal', kind: 'Beneficiary', category: 'Food' }),
      item({ id: 5, name: 'Sugar', kind: 'Beneficiary', category: 'Food', active: false }),
    ]
    expect(requestItemOptions(items)).toEqual([
      { value: 'Dolomite', label: 'Dolomite' },
      { value: 'Urea Fertilizer', label: 'Urea Fertilizer' },
      { value: 'Dhal', label: 'Dhal (beneficiary item)' },
      { value: 'Rice', label: 'Rice (beneficiary item)' },
    ])
    expect(requestItemOptions(undefined)).toEqual([])
  })

  it('says the kind and category under the picker', () => {
    expect(itemKindLabel({ kind: 'Beneficiary', category: 'Rice' })).toBe('Beneficiary item · Rice')
    expect(itemKindLabel({ kind: 'Fertilizer', category: null })).toBe('Fertilizer')
  })
})

describe('deactivateSummary (#192 PR 2)', () => {
  const c = (waiting: number, inProgress: number) => ({ item: 'Rice', waiting, inProgress })
  it('says so when nothing is open', () => {
    expect(deactivateSummary(c(0, 0))).toEqual(['No open requests.'])
  })
  it('waiting requests can only be rejected; approved ones still go out (singular and plural)', () => {
    expect(deactivateSummary(c(1, 0))).toEqual([
      '1 request is waiting for a decision: it can’t be approved while Rice is inactive (it can still be rejected).',
    ])
    expect(deactivateSummary(c(0, 3))).toEqual(['3 approved requests will still be delivered at their approved price.'])
    expect(deactivateSummary(c(2, 1))).toEqual([
      '2 requests are waiting for a decision: they can’t be approved while Rice is inactive (they can still be rejected).',
      '1 approved request will still be delivered at its approved price.',
    ])
  })
})


describe('unit cost hint on Incoming stock', () => {
  it('a beneficiary item is not called a fertilizer stock purchase; it says how the Expense report groups it', () => {
    const hint = unitCostHint('Beneficiary')
    expect(hint).not.toMatch(/fertilizer stock purchase/i)
    expect(hint).toBe('What the factory paid. The Expense report counts it with the stock bought, in the same group as fertilizer stock.')
  })

  it('fertilizer, and a batch of unknown kind, keep the fertilizer wording', () => {
    for (const k of ['Fertilizer', undefined, null] as const) {
      expect(unitCostHint(k)).toBe('What the factory paid. Counted as a fertilizer stock purchase on the Expense report.')
    }
  })
})
