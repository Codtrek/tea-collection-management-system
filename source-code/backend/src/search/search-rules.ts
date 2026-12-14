import type { ModuleKey } from '../admin/admin-map';

/*
  Global search (header box): the rules, pure and tested. What may be searched is a short,
  explicit list per group — names, IDs and references only. NIC, phone and bank numbers are never
  matched and never returned; each group's SQL lists its columns (search.service.ts).
*/

export type SearchGroupKey =
  | 'employees'
  | 'estates'
  | 'collections'
  | 'fertilizerRequests';

export interface SearchGroupSpec {
  key: SearchGroupKey;
  label: string;
  /** the permission module whose view (or higher) shows this group */
  module: ModuleKey;
  /** the existing list page, filtered (`q` is appended) */
  listHref: string;
}

export const SEARCH_GROUPS: SearchGroupSpec[] = [
  {
    key: 'employees',
    label: 'Employees',
    module: 'employees',
    listHref: '/employees?q=',
  },
  {
    key: 'estates',
    label: 'Estates & owners',
    module: 'estateOwners',
    listHref: '/estates?q=',
  },
  {
    key: 'collections',
    label: 'Collection records',
    module: 'collection',
    listHref: '/collections?q=',
  },
  {
    key: 'fertilizerRequests',
    label: 'Fertilizer requests',
    module: 'fertilizer',
    listHref: '/fertilizer/requests?tab=all&q=',
  },
];

export const SEARCH_MIN = 2;
export const SEARCH_MAX = 60;
export const PER_GROUP = 5;

export interface SearchItem {
  id: string;
  title: string;
  meta: string;
  href: string;
}

export interface SearchGroup {
  key: SearchGroupKey;
  label: string;
  /** every match, not just the ones shown */
  total: number;
  items: SearchItem[];
  viewAllHref: string;
}

export interface SearchResponse {
  query: string;
  groups: SearchGroup[];
  /** groups the caller's role can't see (no count is given for them) */
  hidden: SearchGroupKey[];
}

/** The trimmed term, or why it can't be searched. */
export function searchTerm(
  raw: unknown,
): { ok: true; term: string } | { ok: false; error: string } {
  const term = typeof raw === 'string' ? raw.trim() : '';
  if (term.length < SEARCH_MIN)
    return { ok: false, error: `Type at least ${SEARCH_MIN} characters.` };
  if (term.length > SEARCH_MAX)
    return {
      ok: false,
      error: `Search for at most ${SEARCH_MAX} characters.`,
    };
  return { ok: true, term };
}

/** `%term%` for ILIKE … ESCAPE '\', with the term's own `\`, `%` and `_` taken literally. */
export const likePattern = (term: string) =>
  `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** The groups a role may see (level other than `none`), and the ones it may not. */
export function visibleGroups(levels: Partial<Record<string, string>>): {
  shown: SearchGroupSpec[];
  hidden: SearchGroupKey[];
} {
  const can = (g: SearchGroupSpec) => {
    const level = levels[g.module];
    return level !== undefined && level !== 'none';
  };
  return {
    shown: SEARCH_GROUPS.filter(can),
    hidden: SEARCH_GROUPS.filter((g) => !can(g)).map((g) => g.key),
  };
}

/** 'agent_assigned' → 'Agent Assigned' (the portal's labels for these statuses). */
export const statusLabel = (s: string) =>
  s
    .split('_')
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ');
