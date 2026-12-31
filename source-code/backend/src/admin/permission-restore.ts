import { defaultMatrix } from '../auth/default-permissions';
import {
  cellLock,
  MODULE_KEYS,
  PORTAL_ROLES,
  SEPARATED_ADMIN_LEVELS,
  type ModuleKey,
  type PermissionChange,
  type PermissionLevel,
  type PermissionMatrix,
  type PortalRole,
} from './admin-map';

/**
 * Restore defaults (#190) — what putting a factory's permission matrix back to the default list
 * (`DEFAULT_PERMISSIONS`, the same list a new factory gets) would change. Pure: no DB, no Nest.
 */

export interface StoredCell {
  role: string;
  module: string;
  level: string;
}

export interface RestorePlan {
  /**
   * Every cell whose level differs from the default (a missing row reads as `none`), including
   * keys the factory never had and Administrator cells that were dropped (repaired to Approve).
   * These are shown in the review and must be sent back exactly.
   */
  changes: PermissionChange[];
  /** Missing rows whose default is `none`: written too so the matrix is complete, nothing changes. */
  fill: { role: PortalRole; module: ModuleKey }[];
  /** The matrix after the restore. */
  after: PermissionMatrix;
}

export function restorePlan(
  current: StoredCell[],
  defaults: PermissionMatrix = defaultMatrix(),
): RestorePlan {
  const changes: PermissionChange[] = [];
  const fill: RestorePlan['fill'] = [];
  const after = {} as PermissionMatrix;
  for (const role of PORTAL_ROLES) {
    after[role] = {} as PermissionMatrix[PortalRole];
    for (const module of MODULE_KEYS) {
      const row = current.find((r) => r.role === role && r.module === module);
      const from = (row?.level as PermissionLevel | undefined) ?? 'none';
      const to = defaults[role][module];
      after[role][module] = to;
      if (from !== to) changes.push({ role, module, from, to });
      else if (!row) fill.push({ role, module });
    }
  }
  assertNoLockout(after);
  return { changes, fill, after };
}

/**
 * An Administrator can never lock themselves out by restoring: after the restore every pinned
 * Administrator cell (Administration included) is Approve, and every capped one is within
 * None/View. Throws when the default list would break that, so nothing is written.
 */
export function assertNoLockout(after: PermissionMatrix): void {
  for (const module of MODULE_KEYS) {
    const lock = cellLock('Administrator', module);
    const level = after.Administrator[module];
    if (lock === 'pinned' && level !== 'approve') {
      throw new LockoutError(module, level);
    }
    if (lock === 'capped' && !SEPARATED_ADMIN_LEVELS.includes(level)) {
      throw new LockoutError(module, level);
    }
  }
}

export class LockoutError extends Error {
  constructor(
    readonly module: ModuleKey,
    readonly level: PermissionLevel,
  ) {
    super(
      `The default permissions would give the Administrator "${level}" on ${module}, which the locks don't allow. Nothing was changed.`,
    );
  }
}

/** Same cells at the same levels, in any order (the portal's list against the server's plan). */
export function sameChanges(
  sent: { role: string; module: string; level: string }[],
  planned: PermissionChange[],
): boolean {
  if (sent.length !== planned.length) return false;
  const want = new Set(planned.map((c) => `${c.role}:${c.module}:${c.to}`));
  const got = new Set(sent.map((e) => `${e.role}:${e.module}:${e.level}`));
  if (got.size !== sent.length) return false;
  for (const k of got) if (!want.has(k)) return false;
  return true;
}
