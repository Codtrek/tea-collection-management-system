/**
 * The platform jobs (Multi-Factory-Addendum §2): adding a factory, opening / closing one, and
 * releasing a phone number / NIC. No factory's staff can do these. They run only from the
 * guarded, server-only CLI (`platform-cli.ts`), in the same way as break-glass recovery
 * (`scripts/admin-recover.ts`): each job is ONE transaction that includes its audit row, so if
 * any step — the audit row included — fails, nothing changes.
 */
import { applySettingPatch, changedFields } from '../admin/settings-schema';
import { formatAuditId } from '../audit/audit-map';
import {
  type SecuritySettings,
  securitySettingsFrom,
} from '../auth/security-settings';
import type { Queryable } from '../scripts/admin-recover';
import type { FactoryStatus } from '../users/factory.entity';
import {
  isReleasedPhone,
  maskNic,
  maskPhone,
  phoneVariants,
  releasedPhone,
} from './identity-rules';
import { localDate } from '../dispatch/dispatch-map';
import {
  hasNoPrice,
  provisionFactory,
  type ProvisionResult,
} from './factory-defaults';
import { activationRefusal, type PlatformCommand } from './platform-rules';

export const PLATFORM_ACTOR = 'Platform script';

/** A refusal the operator should read; the CLI prints it and exits 1. Nothing was changed. */
export class PlatformRefusal extends Error {}

export type AddFactory = Extract<PlatformCommand, { kind: 'add-factory' }>;
export type SetStatus = Extract<
  PlatformCommand,
  { kind: 'set-factory-status' }
>;
export type Release = Extract<PlatformCommand, { kind: 'release-identity' }>;
export type SetSetting = Extract<PlatformCommand, { kind: 'set-setting' }>;

/** Runs `work` in one transaction; ROLLBACK on any error. */
async function inTransaction<T>(
  db: Queryable,
  work: () => Promise<T>,
): Promise<T> {
  await db.query('BEGIN');
  try {
    const result = await work();
    await db.query('COMMIT');
    return result;
  } catch (err) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw err;
  }
}

/**
 * Inside the job's transaction, so a failed audit row rolls the job back (AuditService.record
 * is best-effort and can't be used here). Ids follow AuditService: count()+1, retrying on a
 * primary-key clash, each try under a savepoint. Same approach as admin-recover's insertAudit.
 */
export async function insertPlatformAudit(
  db: Queryable,
  row: {
    action: string;
    record: string;
    recordHref: string | null;
    details: string;
    before: Record<string, unknown> | null;
    after: Record<string, unknown> | null;
    reason: string | null;
  },
): Promise<string> {
  const { rows } = await db.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM audit_logs',
  );
  let seq = Number(rows[0]?.n ?? 0) + 1;
  for (let attempt = 0; ; attempt++) {
    const id = formatAuditId(seq);
    await db.query('SAVEPOINT audit_row');
    try {
      await db.query(
        `INSERT INTO audit_logs (id, user_id, user_name, role, action, module, record, record_href, details, before, after, reason)
         VALUES ($1, NULL, $2, 'Platform', $3, 'Administration', $4, $5, $6, $7, $8, $9)`,
        [
          id,
          PLATFORM_ACTOR,
          row.action,
          row.record.slice(0, 120),
          row.recordHref,
          row.details,
          row.before === null ? null : JSON.stringify(row.before),
          row.after === null ? null : JSON.stringify(row.after),
          row.reason,
        ],
      );
      await db.query('RELEASE SAVEPOINT audit_row');
      return id;
    } catch (err) {
      await db.query('ROLLBACK TO SAVEPOINT audit_row');
      const code = (err as { code?: string }).code;
      if (code !== '23505' || attempt >= 4) throw err;
      seq += 1 + attempt;
    }
  }
}

// ── add-factory ─────────────────────────────────────────────────────

export interface AddFactoryResult {
  factoryId: number;
  adminUserId: number;
  auditId: string;
  /** the defaults (and any given rates) it starts with */
  provisioned: ProvisionResult;
}

/** Which money rates a new factory was given; the rest are "not set". */
function ratesGiven(cmd: AddFactory): string[] {
  const r = cmd.rates ?? {};
  return [
    r.leafPrice ? 'leaf price' : '',
    r.transport ? 'transport rate' : '',
    r.itemPrices?.length
      ? `${r.itemPrices.length} item(s) with ${r.itemPrices.filter((p) => !hasNoPrice(p)).length} item price(s)`
      : '',
    r.rolePay?.length ? `${r.rolePay.length} role pay rate(s)` : '',
  ].filter(Boolean);
}

/**
 * A new factory starts inactive and not accepting suppliers, with its first Administrator
 * (temporary password, change forced at first sign-in). The plain password never reaches here.
 * It gets the default permissions, categories, holiday types, weekly holiday and settings in the
 * same transaction (F8a); money rates only if `cmd.rates` gives them, dated today.
 */
export async function addFactory(
  db: Queryable,
  cmd: AddFactory,
  passwordHash: string,
  now: Date = new Date(),
): Promise<AddFactoryResult> {
  return inTransaction(db, async () => {
    // factories.name has no unique constraint: serialise concurrent adds for the name check
    await db.query('LOCK TABLE factories IN SHARE ROW EXCLUSIVE MODE');
    const { rows: same } = await db.query<{ id: number }>(
      'SELECT id FROM factories WHERE lower(btrim(name)) = lower($1)',
      [cmd.name],
    );
    if (same[0]) {
      throw new PlatformRefusal(
        `A factory with this name already exists (#${same[0].id}).`,
      );
    }
    const { rows: phoneTaken } = await db.query(
      'SELECT 1 AS taken FROM users WHERE phone = ANY($1::text[])',
      [phoneVariants(cmd.adminPhone)],
    );
    if (phoneTaken.length) {
      throw new PlatformRefusal(
        "Another account already uses the Administrator's phone number.",
      );
    }
    // one person = one NIC = one portal login, platform-wide (as in System Users)
    const { rows: nicTaken } = await db.query(
      `SELECT 1 AS taken FROM factory_employees WHERE upper(btrim(nic)) = $1
       UNION ALL SELECT 1 AS taken FROM users WHERE upper(btrim(nic)) = $1`,
      [cmd.adminNic],
    );
    if (nicTaken.length) {
      throw new PlatformRefusal(
        "The Administrator's NIC already belongs to a login.",
      );
    }

    const { rows: f } = await db.query<{ id: number }>(
      `INSERT INTO factories (name, location, status, contact_phone, contact_email, accepting_new_suppliers)
       VALUES ($1, $2, 'inactive', $3, $4, false) RETURNING id`,
      [cmd.name, cmd.area, cmd.phone, cmd.email],
    );
    const factoryId = f[0].id;
    const { rows: u } = await db.query<{ id: number }>(
      `INSERT INTO users (phone, name, password_hash, role, status, must_change_password, token_version, failed_login_count, locked_until)
       VALUES ($1, $2, $3, 'factory_admin', 'active', true, 0, 0, NULL) RETURNING id`,
      [cmd.adminPhone, cmd.adminName.slice(0, 32), passwordHash],
    );
    const adminUserId = u[0].id;
    await db.query(
      `INSERT INTO factory_employees (user_id, factory_id, name, nic, role, is_active)
       VALUES ($1, $2, $3, $4, 'factory_admin', true)`,
      [adminUserId, factoryId, cmd.adminName, cmd.adminNic],
    );
    // never starts without permissions or settings; money rates only as given (else "not set")
    const provisioned = await provisionFactory(db, factoryId, {
      date: localDate(now),
      by: PLATFORM_ACTOR,
      rates: cmd.rates,
    });
    const given = ratesGiven(cmd);

    const auditId = await insertPlatformAudit(db, {
      action: 'Added a factory',
      record: `Factory #${factoryId} ${cmd.name}`,
      recordHref: null,
      details: `Added ${cmd.name} (${cmd.area}), inactive and not accepting new suppliers, with its first Administrator ${cmd.adminName} (temporary password, change required at first sign-in). Starting rates: ${given.length ? given.join(', ') : 'none (not set)'}`,
      before: null,
      after: {
        factory: cmd.name,
        area: cmd.area,
        status: 'inactive',
        acceptingNewSuppliers: false,
        administrator: cmd.adminName,
        administratorPhone: maskPhone(cmd.adminPhone),
        administratorNic: maskNic(cmd.adminNic),
        startingRates: cmd.rates ?? null,
      },
      reason: 'Platform job (npm run platform -- add-factory)',
    });
    return { factoryId, adminUserId, auditId, provisioned };
  });
}

// ── set-factory-status ──────────────────────────────────────────────

interface FactoryRow extends Record<string, unknown> {
  id: number;
  name: string;
  status: FactoryStatus;
}

/** For the confirmation prompt (no lock). */
export async function findFactory(
  db: Queryable,
  factoryId: number,
): Promise<FactoryRow> {
  const { rows } = await db.query<FactoryRow>(
    'SELECT id, name, status FROM factories WHERE id = $1',
    [factoryId],
  );
  if (!rows[0]) throw new PlatformRefusal(`There is no factory #${factoryId}.`);
  return rows[0];
}

/** The same refusal `setFactoryStatus` applies, checked before the operator is asked to confirm. */
export async function statusRefusal(
  db: Queryable,
  cmd: SetStatus,
): Promise<string | null> {
  const { rows } = await db.query<FactoryRow>(
    'SELECT id, name, status FROM factories ORDER BY id',
  );
  return activationRefusal(cmd.factoryId, cmd.status, rows);
}

export async function setFactoryStatus(
  db: Queryable,
  cmd: SetStatus,
): Promise<{ name: string; auditId: string }> {
  return inTransaction(db, async () => {
    const { rows: all } = await db.query<FactoryRow>(
      'SELECT id, name, status FROM factories ORDER BY id FOR UPDATE',
    );
    const refusal = activationRefusal(cmd.factoryId, cmd.status, all);
    if (refusal) throw new PlatformRefusal(refusal);
    const target = all.find((f) => f.id === cmd.factoryId)!;
    await db.query('UPDATE factories SET status = $2 WHERE id = $1', [
      cmd.factoryId,
      cmd.status,
    ]);
    const auditId = await insertPlatformAudit(db, {
      action: cmd.status === 'active' ? 'Opened a factory' : 'Closed a factory',
      record: `Factory #${target.id} ${target.name}`,
      recordHref: null,
      details:
        cmd.status === 'active'
          ? `${target.name} is open: its staff and agents can sign in`
          : `${target.name} is closed: its staff and agents can't sign in`,
      before: { status: target.status },
      after: { status: cmd.status },
      reason: 'Platform job (npm run platform -- set-factory-status)',
    });
    return { name: target.name, auditId };
  });
}

// ── release-identity ────────────────────────────────────────────────

interface HolderRow extends Record<string, unknown> {
  id: number;
  name: string;
  phone: string;
  nic: string | null;
  role: string;
  status: string;
}

export interface ReleaseSummary {
  userId: number;
  name: string;
  role: string;
  status: string;
  phone: string | null;
  nic: string | null;
  estates: number;
}

const HOLDER_SQL = 'SELECT id, name, phone, nic, role, status FROM users';

/** The login holding the phone / NIC, refused unless it's an estate owner not yet released. */
async function holderOf(
  db: Queryable,
  cmd: Release,
  lock: boolean,
): Promise<{ user: HolderRow; summary: ReleaseSummary }> {
  const forUpdate = lock ? ' FOR UPDATE' : '';
  let user: HolderRow | undefined;
  if (cmd.by === 'phone') {
    ({
      rows: [user],
    } = await db.query<HolderRow>(
      `${HOLDER_SQL} WHERE phone = ANY($1::text[]) ORDER BY id LIMIT 1${forUpdate}`,
      [phoneVariants(cmd.value)],
    ));
  } else {
    ({
      rows: [user],
    } = await db.query<HolderRow>(
      `${HOLDER_SQL} WHERE upper(btrim(nic)) = $1 ORDER BY id LIMIT 1${forUpdate}`,
      [cmd.value],
    ));
    if (!user) {
      const { rows: owners } = await db.query<{ user_id: number }>(
        'SELECT user_id FROM tea_estate_owners WHERE upper(btrim(nic)) = $1 ORDER BY id LIMIT 1',
        [cmd.value],
      );
      if (owners[0]) {
        ({
          rows: [user],
        } = await db.query<HolderRow>(
          `${HOLDER_SQL} WHERE id = $1${forUpdate}`,
          [owners[0].user_id],
        ));
      }
    }
  }
  const what = cmd.by === 'phone' ? 'phone number' : 'NIC';
  if (!user) throw new PlatformRefusal(`No login holds this ${what}.`);
  if (user.role !== 'estate_owner') {
    throw new PlatformRefusal(
      `This ${what} belongs to a ${user.role} login. Staff identities are handled by their factory, not the platform.`,
    );
  }
  if (isReleasedPhone(user.phone)) {
    throw new PlatformRefusal('This login was already released.');
  }
  const { rows: owner } = await db.query<{
    id: number;
    name: string;
    nic: string | null;
  }>('SELECT id, name, nic FROM tea_estate_owners WHERE user_id = $1', [
    user.id,
  ]);
  const { rows: estates } = await db.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM estates WHERE owner_id = $1',
    [owner[0]?.id ?? -1],
  );
  return {
    user,
    summary: {
      userId: user.id,
      name: owner[0]?.name ?? user.name,
      role: user.role,
      status: user.status,
      phone: maskPhone(user.phone),
      nic: maskNic(user.nic ?? owner[0]?.nic),
      estates: Number(estates[0]?.n ?? 0),
    },
  };
}

/** What a release would change (no lock, no write): the dry run and the confirmation prompt. */
export async function findHolder(
  db: Queryable,
  cmd: Release,
): Promise<ReleaseSummary> {
  return (await holderOf(db, cmd, false)).summary;
}

/**
 * Frees the phone / NIC: the login keeps a placeholder phone and no NIC, is suspended and
 * signed out everywhere (token_version + 1); the owner profile loses its contact and NIC.
 */
export async function releaseIdentity(
  db: Queryable,
  cmd: Release,
): Promise<{ summary: ReleaseSummary; auditId: string }> {
  return inTransaction(db, async () => {
    const { user, summary } = await holderOf(db, cmd, true);
    const placeholder = releasedPhone(user.id);
    await db.query(
      `UPDATE users SET phone = $2, nic = NULL, status = 'suspended', token_version = token_version + 1
       WHERE id = $1`,
      [user.id, placeholder],
    );
    await db.query(
      'UPDATE tea_estate_owners SET contact = NULL, nic = NULL WHERE user_id = $1',
      [user.id],
    );
    const auditId = await insertPlatformAudit(db, {
      action: 'Released a phone / NIC',
      record: `USR-${String(user.id).padStart(4, '0')} ${summary.name}`,
      recordHref: null,
      details: `Freed the phone number and NIC of ${summary.name} so the real person can register; the login is suspended and signed out everywhere`,
      before: {
        phone: summary.phone,
        nic: summary.nic,
        status: summary.status,
      },
      after: { phone: placeholder, nic: null, status: 'suspended' },
      reason: cmd.reason,
    });
    return { summary, auditId };
  });
}

// ── platform settings (F8b) ─────────────────────────────────────────

/** The session & security settings in use: the stored values, defaults where none are stored. */
export async function readPlatformSettings(
  db: Queryable,
): Promise<{ security: SecuritySettings; stored: boolean }> {
  const { rows } = await db.query<{ value: unknown }>(
    'SELECT value FROM system_settings WHERE key = $1',
    ['security'],
  );
  return {
    security: securitySettingsFrom(rows[0]?.value),
    stored: rows.length > 0,
  };
}

export interface SettingPreview {
  /** what is saved: the stored value with the change merged in */
  value: unknown;
  before: SecuritySettings;
  after: SecuritySettings;
  changed: string[];
}

/**
 * Checks a change with the rules System Settings used (`settings-schema.ts`), without saving.
 * Refuses a value out of range, an unknown field, or no change at all.
 */
export async function previewSetting(
  db: Queryable,
  cmd: SetSetting,
  lock = false,
): Promise<SettingPreview> {
  const { rows } = await db.query<{ value: unknown }>(
    `SELECT value FROM system_settings WHERE key = $1${lock ? ' FOR UPDATE' : ''}`,
    [cmd.key],
  );
  const res = applySettingPatch(cmd.key, cmd.patch, rows[0]?.value);
  if (!res.ok) throw new PlatformRefusal(res.error);
  const before = securitySettingsFrom(rows[0]?.value);
  const after = securitySettingsFrom(res.value);
  const changed = changedFields(before, after);
  if (changed.length === 0) {
    throw new PlatformRefusal(
      'Nothing to change: those are the values in use. Nothing was changed.',
    );
  }
  return { value: res.value, before, after, changed };
}

/** Saves a platform setting for every factory; one transaction with its audit row. */
export async function setPlatformSetting(
  db: Queryable,
  cmd: SetSetting,
): Promise<{ changed: string[]; auditId: string }> {
  return inTransaction(db, async () => {
    const p = await previewSetting(db, cmd, true);
    await db.query(
      `INSERT INTO system_settings (key, value, updated_by, updated_at)
       VALUES ($1, $2::jsonb, $3, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value,
         updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`,
      [cmd.key, JSON.stringify(p.value), PLATFORM_ACTOR],
    );
    const auditId = await insertPlatformAudit(db, {
      action: 'Changed a platform setting',
      record: 'Platform settings · Session & security',
      recordHref: null,
      details: `Changed: ${p.changed.join(', ')} (every factory)`,
      before: { [cmd.key]: p.before },
      after: { [cmd.key]: p.after },
      reason: cmd.reason,
    });
    return { changed: p.changed, auditId };
  });
}
