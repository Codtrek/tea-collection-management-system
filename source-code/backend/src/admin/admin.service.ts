import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { allowCrossFactory } from '../auth/factory-scope';
import { actorFactoryId } from '../auth/session-check';
import { lockGradeRateIds } from '../common/money-locks';
import { AuditService } from '../audit/audit.service';
import { localDate } from '../dispatch/dispatch-map';
import type { AppRole } from '../auth/role-map';
import {
  cellLock,
  type ModuleKey,
  type PortalRole,
  needsReason,
  SEPARATED_ADMIN_LEVELS,
  type PermissionChange,
  type PermissionLevel,
  formatGradeRateId,
  maskAccount,
  type FactoryProfile,
  type PublicFactoryProfile,
  rowsToMatrix,
  type PermissionMatrix,
  type PublicGradeRate,
  factoryLocationRefusal,
} from './admin-map';
import {
  CreateGradeRateDto,
  UpdateFactoryProfileDto,
} from './dto/create-grade-rate.dto';
import {
  cancelError,
  clashMessage,
  isLiveVersionClash,
  newVersionError,
  versionBefore,
  versionStatus,
  type VersionRefusal,
} from './versioning';
import { UpdatePermissionsDto } from './dto/update-permissions.dto';
import { defaultMatrix } from '../auth/default-permissions';
import { LockoutError, restorePlan, sameChanges } from './permission-restore';
import { UpdateSettingsDto } from './dto/update-settings.dto';
import { GradeRateEntity } from './grade-rate.entity';
import { RolePermissionEntity } from './role-permission.entity';
import { SystemSettingEntity } from './system-setting.entity';
import { FactorySettingEntity } from './factory-setting.entity';
import {
  isPlatformSettingKey,
  readFactorySetting,
  writeFactorySetting,
} from './factory-settings';
import { readPayrollSettings } from '../employees/payroll-settings.service';
import { readEstateAdvanceSettings } from '../estates/estate-advance-settings.service';
import {
  SECURITY_SETTINGS_KEY,
  SecuritySettingsService,
  securitySettingsFrom,
} from '../auth/security-settings';
import {
  applySettingPatch,
  changedFields,
  RETIRED_SETTING_KEYS,
  SETTING_LABELS,
  stableJson,
  type WritableSettingKey,
} from './settings-schema';

/** Acting user — `sub` (users.id) is carried so self-suspend can be blocked. */
export interface Actor {
  name: string;
  role: AppRole;
  sub: number;
  /** the portal user's factory, from the session check (never from the token) */
  factoryId?: number;
}

@Injectable()
export class AdminService {
  constructor(
    @InjectRepository(GradeRateEntity)
    private readonly gradeRateRepo: Repository<GradeRateEntity>,
    @InjectRepository(RolePermissionEntity)
    private readonly permissionRepo: Repository<RolePermissionEntity>,
    @InjectRepository(SystemSettingEntity)
    private readonly settingRepo: Repository<SystemSettingEntity>,
    @InjectRepository(FactorySettingEntity)
    private readonly factorySettingRepo: Repository<FactorySettingEntity>,
    private readonly audit: AuditService,
  ) {}

  // ── ADM-01 — grade rates ────────────────────────────────────────

  /**
   * Versions newest first. "Current" is the live version in force TODAY (Colombo calendar); a
   * later one is "scheduled"; a cancelled one is kept and shown as such (Administration-Addendum §3).
   */
  async listGradeRates(
    factoryId: number,
    now: Date = new Date(),
  ): Promise<PublicGradeRate[]> {
    // the caller's factory's versions only (M2): each factory sets its own leaf price
    const rows = await this.gradeRateRepo.find({
      where: { factoryId },
      order: { effectiveDate: 'DESC' },
    });
    const today = localDate(now);
    return rows.map((r) => {
      const status = versionStatus(r, rows, today);
      return {
        id: r.id,
        superRate: Number(r.superRate),
        normalRate: Number(r.normalRate),
        effectiveDate: r.effectiveDate,
        setBy: r.setBy,
        reason: r.reason,
        status,
        current: status === 'current',
        scheduled: status === 'scheduled',
        cancelled: cancelledOf(r),
      };
    });
  }

  /**
   * Publishes a new rate version (versioning.ts): a reason, today or later, one live version per
   * date, never identical to the version it follows. Rates apply by DELIVERY date, so a version
   * starting today also prices deliveries already recorded today (the portal warns about this).
   */
  async createGradeRate(
    dto: CreateGradeRateDto,
    actor: Actor,
    now: Date = new Date(),
  ): Promise<PublicGradeRate> {
    const factoryId = actorFactoryId(actor);
    const rows = await this.gradeRateRepo.find({ where: { factoryId } });
    const before = versionBefore(rows, dto.effectiveDate);
    refuse(
      newVersionError(
        rows,
        dto.effectiveDate,
        localDate(now),
        (v) =>
          Number(v.superRate) === dto.superRate &&
          Number(v.normalRate) === dto.normalRate,
        'grade rate',
        dto.reason,
      ),
    );
    const year = new Date(dto.effectiveDate).getFullYear();
    const entity = await this.gradeRateRepo.manager
      .transaction(async (m) => {
        // one GR- numbering for every factory: under the lock, the highest number in use + 1
        await lockGradeRateIds(m);
        const repo = m.getRepository(GradeRateEntity);
        const ids = await allowCrossFactory(() =>
          repo.find({ select: { id: true } }),
        );
        const seq =
          Math.max(
            0,
            ...ids.map((r) => Number(/-(\d+)$/.exec(r.id)?.[1] ?? 0)),
          ) + 1;
        return repo.save(
          repo.create({
            id: formatGradeRateId(year, seq),
            superRate: String(dto.superRate),
            normalRate: String(dto.normalRate),
            effectiveDate: dto.effectiveDate,
            setBy: actor.name,
            reason: dto.reason.trim(),
            cancelledAt: null,
            cancelledBy: null,
            cancelReason: null,
            factoryId,
          }),
        );
      })
      .catch((err: unknown) => {
        // two versions for one date at the same moment: the database stops the second
        if (isLiveVersionClash(err)) {
          throw new ConflictException(
            clashMessage('grade rate', dto.effectiveDate),
          );
        }
        throw err;
      });

    const was = before
      ? `Super Rs. ${Number(before.superRate)} → ${dto.superRate}/kg · Normal Rs. ${Number(before.normalRate)} → ${dto.normalRate}/kg`
      : `Super Rs. ${dto.superRate}/kg · Normal Rs. ${dto.normalRate}/kg`;
    await this.audit.record(
      { name: actor.name, role: actor.role, sub: actor.sub },
      {
        action: 'Updated grade rates',
        module: 'Administration',
        record: `Rates effective ${dto.effectiveDate}`,
        recordHref: SETUP_HREF,
        details: `${was} — ${dto.reason.trim()}`,
      },
    );

    const list = await this.listGradeRates(factoryId, now);
    return list.find((r) => r.id === entity.id)!;
  }

  /** Cancels a scheduled version before it starts. Kept and audited, never deleted. */
  async cancelGradeRate(
    id: string,
    reason: string,
    actor: Actor,
    now: Date = new Date(),
  ): Promise<PublicGradeRate[]> {
    const factoryId = actorFactoryId(actor);
    // another factory's version is 404, the same as a missing one
    // In one transaction with the row locked: two cancels at the same moment wait for each
    // other, and the second sees the first's cancellation ("already cancelled", 400).
    const row = await this.gradeRateRepo.manager.transaction(async (m) => {
      const repo = m.getRepository(GradeRateEntity);
      const r = await repo.findOne({
        where: { id, factoryId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!r)
        throw new NotFoundException(`Grade-rate version ${id} not found.`);
      const why = cancelError(r, localDate(now), reason);
      if (why) throw new BadRequestException(why);
      r.cancelledAt = now;
      r.cancelledBy = actor.name;
      r.cancelReason = reason.trim();
      return repo.save(r);
    });
    await this.audit.record(
      { name: actor.name, role: actor.role, sub: actor.sub },
      {
        action: 'Cancelled scheduled grade rates',
        module: 'Administration',
        record: `Rates effective ${row.effectiveDate}`,
        recordHref: SETUP_HREF,
        details: `Super Rs. ${Number(row.superRate)}/kg · Normal Rs. ${Number(row.normalRate)}/kg — ${reason.trim()}`,
      },
    );
    return this.listGradeRates(factoryId, now);
  }

  // ── ADM-01 — factory profile (Administration-Addendum §2) ─────────

  async getFactoryProfile(actor: Actor): Promise<PublicFactoryProfile> {
    this.assertIsAdmin(actor);
    return toPublicProfile(await this.readProfile(actorFactoryId(actor)));
  }

  async updateFactoryProfile(
    dto: UpdateFactoryProfileDto,
    actor: Actor,
  ): Promise<PublicFactoryProfile> {
    const factoryId = actorFactoryId(actor);
    const before = await this.readProfile(factoryId);
    const accountNumber =
      dto.accountNumber === undefined
        ? before.bank.accountNumber
        : dto.accountNumber.replace(/\s/g, '');
    if (accountNumber && !/^\d{6,20}$/.test(accountNumber)) {
      throw new BadRequestException(
        'The account number should be 6 to 20 digits.',
      );
    }
    const lat = dto.lat === undefined ? before.lat : dto.lat;
    const lng = dto.lng === undefined ? before.lng : dto.lng;
    const where = factoryLocationRefusal(lat, lng);
    if (where) throw new BadRequestException(where);
    const after: FactoryProfile = {
      name: dto.name.trim(),
      registrationNo: dto.registrationNo.trim(),
      address: dto.address.trim(),
      contact: dto.contact.trim(),
      email: dto.email.trim(),
      lat,
      lng,
      bank: {
        bank: dto.bank.trim(),
        branch: dto.branch.trim(),
        accountName: dto.accountName.trim(),
        accountNumber,
      },
    };
    const flat = (p: FactoryProfile) => ({
      name: p.name,
      registrationNo: p.registrationNo,
      address: p.address,
      contact: p.contact,
      email: p.email,
      location: p.lat !== null && p.lng !== null ? `${p.lat}, ${p.lng}` : '',
      bank: p.bank.bank,
      branch: p.bank.branch,
      accountName: p.bank.accountName,
      // never the full number in the audit log
      accountNumber: maskAccount(p.bank.accountNumber),
    });
    const a = flat(before);
    const b = flat(after);
    const changed = (Object.keys(b) as (keyof typeof b)[]).filter(
      (k) => a[k] !== b[k],
    );
    if (changed.length === 0) return toPublicProfile(before);
    await writeFactorySetting(
      this.factorySettingRepo,
      factoryId,
      FACTORY_PROFILE_KEY,
      after,
      actor.name,
    );
    await this.audit.record(
      { name: actor.name, role: actor.role, sub: actor.sub },
      {
        action: 'Updated factory details',
        module: 'Administration',
        record: 'Factory profile',
        recordHref: SETUP_HREF,
        details: changed
          .map((k) => `${k}: ${a[k] || '—'} → ${b[k] || '—'}`)
          .join(' · '),
      },
    );
    return toPublicProfile(after);
  }

  private async readProfile(factoryId: number): Promise<FactoryProfile> {
    const stored = await readFactorySetting(
      this.factorySettingRepo,
      factoryId,
      FACTORY_PROFILE_KEY,
    );
    const v = (stored ?? {}) as Partial<FactoryProfile>;
    const s = (x: unknown) => (typeof x === 'string' ? x : '');
    return {
      name: s(v.name),
      registrationNo: s(v.registrationNo),
      address: s(v.address),
      contact: s(v.contact),
      email: s(v.email),
      lat: typeof v.lat === 'number' ? v.lat : null,
      lng: typeof v.lng === 'number' ? v.lng : null,
      bank: {
        bank: s(v.bank?.bank),
        branch: s(v.bank?.branch),
        accountName: s(v.bank?.accountName),
        accountNumber: s(v.bank?.accountNumber),
      },
    };
  }

  // ── ADM-02 — permission matrix ──────────────────────────────────

  /** The factory's own matrix (M2); another factory's cells are never shown. */
  async getPermissionMatrix(factoryId: number): Promise<PermissionMatrix> {
    const rows = await this.permissionRepo.find({ where: { factoryId } });
    return rowsToMatrix(rows);
  }

  /**
   * Saves the cells that changed (Users-Roles-Addendum §4). Locked cells are refused even
   * unchanged (the portal never sends them): the Administrator is pinned to `approve`, except on
   * the separated keys where it is capped at None/View. A reason is required when a change
   * touches `approve` or a finance key. One transaction, one audit row with before → after.
   */
  async updatePermissions(
    dto: UpdatePermissionsDto,
    actor: Actor,
  ): Promise<PermissionMatrix> {
    this.assertIsAdmin(actor);
    if (dto.restoredDefaults) return this.restoreDefaultPermissions(dto, actor);
    const factoryId = actorFactoryId(actor);

    for (const entry of dto.entries) {
      const lock = cellLock(entry.role, entry.module);
      if (lock === 'pinned') {
        throw new ForbiddenException(
          'The Administrator keeps full access on this key; it can’t be changed.',
        );
      }
      if (lock === 'capped' && !SEPARATED_ADMIN_LEVELS.includes(entry.level)) {
        throw new ForbiddenException(
          'The Administrator audits this duty: its access here can only be None or View.',
        );
      }
    }

    // only this factory's cells are read and written (M2)
    const current = await this.permissionRepo.find({ where: { factoryId } });
    const levelOf = (role: string, module: string): PermissionLevel =>
      (current.find((r) => r.role === role && r.module === module)?.level as
        | PermissionLevel
        | undefined) ?? 'none';
    const changes: PermissionChange[] = [];
    const seen = new Set<string>();
    for (const e of dto.entries) {
      const k = `${e.role}:${e.module}`;
      if (seen.has(k)) {
        throw new BadRequestException(
          `${e.role} · ${e.module} was sent twice.`,
        );
      }
      seen.add(k);
      const from = levelOf(e.role, e.module);
      // a missing row reads as `none`; still write it so the matrix is complete
      const missing = !current.some(
        (r) => r.role === e.role && r.module === e.module,
      );
      if (from !== e.level || missing) {
        changes.push({ role: e.role, module: e.module, from, to: e.level });
      }
    }
    const real = changes.filter((c) => c.from !== c.to);
    const reason = dto.reason?.trim() || undefined;
    if (needsReason(real) && !reason) {
      throw new BadRequestException(
        'A reason is required when a change touches an approval level or a finance key.',
      );
    }
    if (changes.length === 0) return this.getPermissionMatrix(factoryId);

    await this.permissionRepo.manager.transaction(async (m) => {
      for (const c of changes) {
        await m.save(
          RolePermissionEntity,
          this.permissionRepo.create({
            factoryId,
            role: c.role,
            module: c.module,
            level: c.to,
          }),
        );
      }
    });

    if (real.length > 0) {
      await this.auditPermissionChanges(
        actor,
        'Updated role permissions',
        real,
        reason,
      );
    }

    return this.getPermissionMatrix(factoryId);
  }

  /**
   * Restore defaults (#190) — the default list a new factory gets (`DEFAULT_PERMISSIONS`), for
   * the whole table. Administrator only (checked by the caller and again here by the route).
   */
  getPermissionDefaults(actor: Actor): PermissionMatrix {
    this.assertIsAdmin(actor);
    return defaultMatrix();
  }

  /**
   * Restore defaults (#190): the portal sends every change its review listed. The server works
   * out the same plan from this factory's stored rows and saves only if the two match exactly
   * (409 otherwise: someone changed the matrix in between). Locked cells are accepted only at
   * their default level, and the plan never leaves the Administrator below Approve on a pinned
   * key, so restoring can't lock an Administrator out. Missing rows whose default is None are
   * written too. One transaction, this factory only; one audit row.
   */
  private async restoreDefaultPermissions(
    dto: UpdatePermissionsDto,
    actor: Actor,
  ): Promise<PermissionMatrix> {
    const factoryId = actorFactoryId(actor);
    const defaults = defaultMatrix();
    for (const entry of dto.entries) {
      if (
        cellLock(entry.role, entry.module) &&
        entry.level !== defaults[entry.role][entry.module]
      ) {
        throw new ForbiddenException(
          'The Administrator’s locked cells can only be restored to their default level.',
        );
      }
    }

    const current = await this.permissionRepo.find({ where: { factoryId } });
    let plan: ReturnType<typeof restorePlan>;
    try {
      plan = restorePlan(current, defaults);
    } catch (e) {
      if (e instanceof LockoutError) throw new ConflictException(e.message);
      throw e;
    }
    if (!sameChanges(dto.entries, plan.changes)) {
      throw new ConflictException(
        'The permissions changed since you pressed Restore defaults. Press it again to see the new list.',
      );
    }
    const reason = dto.reason?.trim() || undefined;
    if (needsReason(plan.changes) && !reason) {
      throw new BadRequestException(
        'A reason is required when a change touches an approval level or a finance key.',
      );
    }

    const cells: { role: PortalRole; module: ModuleKey }[] = [
      ...plan.changes,
      ...plan.fill,
    ];
    await this.permissionRepo.manager.transaction(async (m) => {
      for (const c of cells) {
        await m.save(
          RolePermissionEntity,
          this.permissionRepo.create({
            factoryId,
            role: c.role,
            module: c.module,
            level: plan.after[c.role][c.module],
          }),
        );
      }
    });

    await this.auditPermissionChanges(
      actor,
      'Restored default role permissions',
      plan.changes,
      reason,
      plan.fill.length,
    );
    return this.getPermissionMatrix(factoryId);
  }

  /** One audit row for a permission save, with before → after per changed cell. */
  private async auditPermissionChanges(
    actor: Actor,
    action: string,
    real: PermissionChange[],
    reason: string | undefined,
    filled = 0,
  ): Promise<void> {
    const cell = (c: PermissionChange) => `${c.role} · ${c.module}`;
    const note =
      filled > 0
        ? `${filled} missing cell${filled === 1 ? '' : 's'} written as none`
        : '';
    await this.audit.record(
      { name: actor.name, role: actor.role, sub: actor.sub },
      {
        action,
        module: 'Administration',
        record: 'Permission matrix',
        details: [
          real.map((c) => `${cell(c)}: ${c.from} → ${c.to}`).join('; '),
          note,
        ]
          .filter(Boolean)
          .join(' · ')
          .slice(0, 2000),
        before: Object.fromEntries(real.map((c) => [cell(c), c.from])),
        after: Object.fromEntries(real.map((c) => [cell(c), c.to])),
        reason,
      },
    );
  }

  // ── ADM-03 — system settings ────────────────────────────────────

  async getSettings(factoryId: number): Promise<Record<string, unknown>> {
    const rows = await this.storedSettings(factoryId);
    // the factory profile (bank account) has its own masked, audited endpoint; retired keys
    // (the old dead controls) are no longer shown
    const out: Record<string, unknown> = Object.fromEntries(
      rows
        .filter(
          (r) =>
            r.key !== FACTORY_PROFILE_KEY &&
            !RETIRED_SETTING_KEYS.includes(r.key),
        )
        .map((r) => [r.key, r.value]),
    );
    // always the full, effective security settings (defaults where nothing is stored)
    out[SECURITY_SETTINGS_KEY] = securitySettingsFrom(
      out[SECURITY_SETTINGS_KEY],
    );
    // which advance limits a System Settings save has confirmed: only that save stores them
    // (no seed, migration or factory default does), so a missing field is still the built-in
    // placeholder (bug hunt #288, #22)
    out.advanceLimitsConfirmed = advanceLimitsConfirmed(
      out.payroll,
      out.estateAdvances,
    );
    // the advance limits as they are applied (the placeholder defaults where nothing is
    // stored), so the page shows the figure the server uses; other fields stay as stored
    out.payroll = withEffectiveAdvanceLimits(out.payroll);
    out.estateAdvances = {
      ...asObject(out.estateAdvances),
      maxAmount: readEstateAdvanceSettings(out.estateAdvances).maxAmount,
    };
    return out;
  }

  /**
   * ADM-03 — validated per key (`settings-schema.ts`): only the keys System Settings edits, each
   * field checked and merged into what is stored. Nothing is written unless every key passes.
   * One audit row per CHANGED key, with before → after; an unchanged key is not rewritten.
   */
  async updateSettings(
    dto: UpdateSettingsDto,
    actor: Actor,
  ): Promise<Record<string, unknown>> {
    this.assertIsAdmin(actor);
    if (FACTORY_PROFILE_KEY in dto.settings) {
      throw new BadRequestException(
        'Factory details are changed in Factory Setup → General Info.',
      );
    }
    const factoryId = actorFactoryId(actor);
    const stored = new Map(
      (await this.storedSettings(factoryId)).map((r) => [r.key, r.value]),
    );
    const changes: { key: string; before: unknown; after: unknown }[] = [];
    for (const [key, patch] of Object.entries(dto.settings)) {
      const res = applySettingPatch(key, patch, stored.get(key));
      if (!res.ok) throw new BadRequestException(res.error);
      if (stableJson(res.value) !== stableJson(stored.get(key))) {
        changes.push({
          key,
          before: stored.get(key) ?? null,
          after: res.value,
        });
      }
    }

    const now = new Date();
    await this.settingRepo.manager.transaction(async (m) => {
      for (const c of changes) {
        if (isPlatformSettingKey(c.key)) {
          await m.save(
            SystemSettingEntity,
            this.settingRepo.create({
              key: c.key,
              value: c.after,
              updatedBy: actor.name,
              updatedAt: now,
            }),
          );
        } else {
          // F8a: a factory's own setting, never another factory's
          await writeFactorySetting(m, factoryId, c.key, c.after, actor.name);
        }
      }
    });
    if (changes.some((c) => c.key === SECURITY_SETTINGS_KEY)) {
      // a shorter idle limit or session length applies on the very next request
      SecuritySettingsService.invalidate();
    }

    for (const c of changes) {
      const fields = changedFields(c.before, c.after);
      await this.audit.record(
        { name: actor.name, role: actor.role, sub: actor.sub },
        {
          action: 'Updated system setting',
          module: 'Administration',
          record: `System settings · ${SETTING_LABELS[c.key as WritableSettingKey] ?? c.key}`,
          recordHref: '/admin/settings',
          details: fields.length ? `Changed: ${fields.join(', ')}` : undefined,
          before: { [c.key]: c.before },
          after: { [c.key]: c.after },
        },
      );
    }

    return this.getSettings(factoryId);
  }

  /**
   * F8a: the platform keys from `system_settings`, every other key from this factory's own
   * `factory_settings` rows. The old factory keys left in `system_settings` until M3 are never read.
   */
  private async storedSettings(
    factoryId: number,
  ): Promise<{ key: string; value: unknown }[]> {
    const [platform, own] = await Promise.all([
      this.settingRepo.find(),
      this.factorySettingRepo.find({ where: { factoryId } }),
    ]);
    return [
      ...platform.filter((r) => isPlatformSettingKey(r.key)),
      ...own.filter((r) => !isPlatformSettingKey(r.key)),
    ];
  }

  // ── helpers ─────────────────────────────────────────────────────

  /** Every Administration write is Administrator-only (`administration: 'approve'`). */
  private assertIsAdmin(actor: Actor): void {
    if (actor.role !== 'Administrator') {
      throw new ForbiddenException(
        'Only an Administrator can change administration settings.',
      );
    }
  }
}

export const SETUP_HREF = '/admin/factory-setup';
const FACTORY_PROFILE_KEY = 'factoryProfile';

/** past / identical / missing reason → 400; a date clash → 409. */
export function refuse(r: VersionRefusal | null): void {
  if (!r) return;
  throw r.kind === 'clash'
    ? new ConflictException(r.message)
    : new BadRequestException(r.message);
}

export function cancelledOf(r: {
  cancelledAt: Date | null;
  cancelledBy: string | null;
  cancelReason: string | null;
}) {
  return r.cancelledAt
    ? {
        at: new Date(r.cancelledAt).toISOString(),
        by: r.cancelledBy,
        reason: r.cancelReason,
      }
    : null;
}

function toPublicProfile(p: FactoryProfile): PublicFactoryProfile {
  return {
    name: p.name,
    registrationNo: p.registrationNo,
    address: p.address,
    contact: p.contact,
    email: p.email,
    lat: p.lat,
    lng: p.lng,
    bank: {
      bank: p.bank.bank,
      branch: p.bank.branch,
      accountName: p.bank.accountName,
      accountNumberMasked: maskAccount(p.bank.accountNumber),
    },
  };
}

const asObject = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};

/** True for each advance limit a System Settings save has stored (a valid number). */
export function advanceLimitsConfirmed(
  storedPayroll: unknown,
  storedEstateAdvances: unknown,
): { salaryAmount: boolean; salaryPct: boolean; estateAmount: boolean } {
  const isNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
  const p = asObject(storedPayroll);
  const e = asObject(storedEstateAdvances);
  return {
    salaryAmount: isNum(p.advanceMaxAmount),
    salaryPct: isNum(p.advanceMaxPctOfGross),
    estateAmount: isNum(e.maxAmount),
  };
}

/** The stored payroll rules with the two advance-limit figures as the server applies them. */
function withEffectiveAdvanceLimits(stored: unknown): Record<string, unknown> {
  const { advanceMaxAmount, advanceMaxPctOfGross } =
    readPayrollSettings(stored);
  return { ...asObject(stored), advanceMaxAmount, advanceMaxPctOfGross };
}
