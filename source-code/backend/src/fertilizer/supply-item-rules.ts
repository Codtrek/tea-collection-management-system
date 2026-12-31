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
