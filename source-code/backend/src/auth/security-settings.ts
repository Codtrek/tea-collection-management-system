import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SystemSettingEntity } from '../admin/system-setting.entity';

/**
 * `system_settings.security` (System Settings Part 2, Users-Roles-Addendum §4b). Like every
 * setting it is platform-wide: only one factory may be active until the per-factory back office
 * (Multi-Factory-Addendum §6 step 7).
 */
export interface SecuritySettings {
  /** a portal session with no user activity for this long is ended (sign-in, POST /auth/activity) */
  portalIdleMinutes: number;
  /** an agent token lives this long; it is renewed once a day while the app is used */
  agentSessionDays: number;
  /** a temporary password from Add user, Reset password or agent provisioning expires after this */
  tempPasswordHours: number;
}

export const SECURITY_SETTINGS_KEY = 'security';

export const DEFAULT_SECURITY_SETTINGS: SecuritySettings = {
  portalIdleMinutes: 60,
  agentSessionDays: 30,
  tempPasswordHours: 72,
};

/** Whole numbers, inclusive. The settings write refuses anything outside. */
export const SECURITY_RANGES: Record<keyof SecuritySettings, [number, number]> =
  {
    portalIdleMinutes: [5, 240],
    agentSessionDays: [7, 90],
    tempPasswordHours: [1, 168],
  };

export function inSecurityRange(
  field: keyof SecuritySettings,
  v: unknown,
): v is number {
  const [min, max] = SECURITY_RANGES[field];
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
}

/** The stored value, falling back per field to the default (missing, wrong type or out of range). */
export function securitySettingsFrom(value: unknown): SecuritySettings {
  const v = (value && typeof value === 'object' ? value : {}) as Record<
    string,
    unknown
  >;
  const out = { ...DEFAULT_SECURITY_SETTINGS };
  for (const field of Object.keys(out) as (keyof SecuritySettings)[]) {
    if (inSecurityRange(field, v[field])) out[field] = v[field];
  }
  return out;
}

/** How long a read is reused. Every portal request needs the idle limit, so it is cached briefly. */
export const SECURITY_SETTINGS_CACHE_MS = 10_000;

/** Shared by every instance in the process, so a settings save clears it for all of them. */
let cache: { at: number; value: SecuritySettings } | null = null;

@Injectable()
export class SecuritySettingsService {
  constructor(
    @InjectRepository(SystemSettingEntity)
    private readonly repo: Repository<SystemSettingEntity>,
  ) {}

  async get(now: Date = new Date()): Promise<SecuritySettings> {
    if (cache && now.getTime() - cache.at < SECURITY_SETTINGS_CACHE_MS) {
      return cache.value;
    }
    const row = await this.repo.findOne({
      where: { key: SECURITY_SETTINGS_KEY },
    });
    const value = securitySettingsFrom(row?.value);
    cache = { at: now.getTime(), value };
    return value;
  }

  /** Called after a settings save, so a shorter limit applies on the very next request. */
  static invalidate(): void {
    cache = null;
  }
}
