import type { Repository } from 'typeorm';
import type { SupplyItemEntity } from './supply-item.entity';

/** #192 — what an item is: stock given to estates as fertilizer, or as a beneficiary item. */
export const SUPPLY_ITEM_KINDS = ['Fertilizer', 'Beneficiary'] as const;
export type SupplyItemKind = (typeof SUPPLY_ITEM_KINDS)[number];

/**
 * Beneficiary item categories: a fixed list, checked here and not in the database, so adding one
 * is a one-line change with no migration. Fertilizer items have no category.
 */
export const BENEFICIARY_CATEGORIES = ['Food', 'Rice', 'Other'] as const;

export const SUPPLY_ITEM_UNITS = ['kg', 'bags'] as const;

/** The key two names are compared by: "Rice" and " rice " are the same item. */
export const itemKey = (name: string) => name.trim().toLowerCase();

export interface PublicSupplyItem {
  id: number;
  name: string;
  kind: SupplyItemKind;
  category: string | null;
  description: string | null;
  unit: 'kg' | 'bags';
  active: boolean;
  createdBy: string;
  createdAt: string | null;
  updatedAt: string | null;
}

const iso = (d: Date | null | undefined) =>
  d ? new Date(d).toISOString() : null;

export function toPublicSupplyItem(e: SupplyItemEntity): PublicSupplyItem {
  return {
    id: e.id,
    name: e.name,
    kind: e.kind,
    category: e.category,
    description: e.description,
    unit: e.unit,
    active: e.active,
    createdBy: e.createdBy,
    createdAt: iso(e.createdAt),
    updatedAt: iso(e.updatedAt),
  };
}

/**
 * The category an item of `kind` keeps, or the problem in words. A beneficiary item needs one of
 * the fixed categories; a fertilizer item has none (a category sent for one is refused, so a
 * mistake doesn't pass silently).
 */
export function categoryFor(
  kind: SupplyItemKind,
  category: string | null | undefined,
): { category: string | null } | { problem: string } {
  const c = typeof category === 'string' ? category.trim() : '';
  if (kind === 'Fertilizer') {
    return c
      ? { problem: 'A fertilizer item has no category.' }
      : { category: null };
  }
  if (!c) {
    return {
      problem: `Choose a category for a beneficiary item (${BENEFICIARY_CATEGORIES.join(', ')}).`,
    };
  }
  const match = BENEFICIARY_CATEGORIES.find(
    (x) => x.toLowerCase() === c.toLowerCase(),
  );
  return match
    ? { category: match }
    : {
        problem: `"${c}" isn't a beneficiary category (${BENEFICIARY_CATEGORIES.join(', ')}).`,
      };
}

/**
 * The factory's active item called `name` (case and outer spaces ignored), for a new batch or
 * price. Unknown or inactive → the message to show; the caller turns it into a 400.
 */
export async function findActiveItem(
  repo: Repository<SupplyItemEntity>,
  factoryId: number,
  name: string,
): Promise<{ item: SupplyItemEntity } | { problem: string }> {
  const key = itemKey(name ?? '');
  if (!key) return { problem: 'Name the item.' };
  const items = await repo.find({ where: { factoryId } });
  const item = items.find((i) => itemKey(i.name) === key);
  if (!item) {
    return {
      problem: `Add ${name.trim()} on the Items page first (Fertilizer → Items).`,
    };
  }
  if (!item.active) {
    return {
      problem: `${item.name} is inactive. Reactivate it on the Items page to use it again.`,
    };
  }
  return { item };
}

/**
 * #192 PR 2 — the rate a request carries when its beneficiary item was approved with no price in
 * force: given free ("No charge"). 0, not null: null means an old approval still to be priced at
 * dispatch. A request at this rate writes no charge when delivered.
 */
export const NO_CHARGE_RATE = '0.00';

/** true for a request approved as "No charge" (see NO_CHARGE_RATE). */
export const isNoChargeRate = (rate: string | number | null | undefined) =>
  rate !== null && rate !== undefined && Number(rate) === 0;

/** One order line matched to its item: the saved request carries the item's exact name. */
export interface ResolvedOrderLine {
  item: string;
  quantityKg: number;
  supplyItem: SupplyItemEntity;
}

/**
 * Who reads a message about an item: factory staff can fix it on the Items page; an estate owner or
 * manager can't, so they get plain words.
 */
export type ItemAudience = 'factory' | 'owner';

/** "The factory has stopped X." — what an estate owner or manager sees for an inactive item. */
export const ownerStoppedMessage = (name: string) =>
  `The factory has stopped ${name}. Please contact the factory.`;

/**
 * #192 PR 2 — the approval of a request whose item was deactivated after it was made is refused;
 * rejecting it still works. Factory staff see how to fix it, an estate owner sees plain words.
 */
export const deactivatedAfterRequestMessage = (
  name: string,
  audience: ItemAudience,
) =>
  audience === 'owner'
    ? ownerStoppedMessage(name)
    : `${name} was deactivated on the Items page after this request was made. Reactivate it to approve, or reject the request.`;

/**
 * The factory's item called `name` (case and outer spaces ignored), active or not; null when the
 * name isn't on the list (only requests older than the list).
 */
export async function findItemByName(
  repo: Repository<SupplyItemEntity>,
  factoryId: number,
  name: string,
): Promise<SupplyItemEntity | null> {
  const key = itemKey(name ?? '');
  const items = await repo.find({ where: { factoryId } });
  return (
    items.find((i) => i.factoryId === factoryId && itemKey(i.name) === key) ??
    null
  );
}

/**
 * #192 PR 2 — every line of a new request must name an active item of the factory that receives
 * it (case and outer spaces ignored). Another factory's item counts as unknown. The same item twice
 * on one order ("Rice" and "rice ") is refused. Returns the lines under the items' exact names, or
 * the problem in words (the caller turns it into a 400), worded for `audience`.
 */
export async function resolveOrderLines(
  repo: Repository<SupplyItemEntity>,
  factoryId: number,
  lines: readonly { item: string; quantityKg: number }[],
  audience: ItemAudience = 'factory',
): Promise<{ lines: ResolvedOrderLine[] } | { problem: string }> {
  const items = await repo.find({ where: { factoryId } });
  const byKey = new Map(
    items
      .filter((i) => i.factoryId === factoryId)
      .map((i) => [itemKey(i.name), i]),
  );
  const seen = new Set<string>();
  const out: ResolvedOrderLine[] = [];
  for (const line of lines) {
    const name = (line.item ?? '').trim();
    const key = itemKey(name);
    if (!key) return { problem: 'Name the item.' };
    if (seen.has(key)) {
      return { problem: 'Each item can appear only once in an order.' };
    }
    seen.add(key);
    const item = byKey.get(key);
    if (!item) {
      return {
        problem:
          audience === 'owner'
            ? `${name} isn't on the factory's item list.`
            : `${name} is not on this factory's item list. Add it on the Items page first (Fertilizer → Items).`,
      };
    }
    if (!item.active) {
      return {
        problem:
          audience === 'owner'
            ? ownerStoppedMessage(item.name)
            : `${item.name} is inactive, so it can't be requested. Reactivate it on the Items page to use it again.`,
      };
    }
    out.push({
      item: item.name,
      quantityKg: line.quantityKg,
      supplyItem: item,
    });
  }
  return { lines: out };
}

/**
 * The kind of the factory's item called `name`, for requests that only carry the name. An item no
 * longer on the list (only possible for requests older than the list) counts as fertilizer, as
 * before #192.
 */
export function kindOf(
  items: readonly SupplyItemEntity[],
  factoryId: number | null | undefined,
  name: string,
): SupplyItemKind {
  const key = itemKey(name);
  return (
    items.find((i) => i.factoryId === factoryId && itemKey(i.name) === key)
      ?.kind ?? 'Fertilizer'
  );
}
