import { EntityManager, Repository } from 'typeorm';
import { FactorySettingEntity } from './factory-setting.entity';

/**
 * The keys that belong to the platform, not to one factory. They stay in `system_settings`; every
 * other settings key is the factory's own and lives in `factory_settings` (F8a, migration M2).
 */
export const PLATFORM_SETTING_KEYS = [
  'security',
  'passwordPolicy',
  'sessionTimeout',
  'notifications',
  'defaultChannel',
] as const;

export function isPlatformSettingKey(key: string): boolean {
  return (PLATFORM_SETTING_KEYS as readonly string[]).includes(key);
}

type SettingsRepo = Repository<FactorySettingEntity>;

const asRepo = (repo: SettingsRepo | EntityManager): SettingsRepo =>
  'getRepository' in repo && typeof repo.getRepository === 'function'
    ? repo.getRepository(FactorySettingEntity)
    : (repo as SettingsRepo);

/**
 * The stored value of one factory's setting, or undefined when the factory has none (or there is
 * no factory: then callers use their code defaults and never another factory's value). This is the
 * only way a factory-level setting is read.
 */
export async function readFactorySetting(
  repo: SettingsRepo | EntityManager,
  factoryId: number | null | undefined,
  key: string,
): Promise<unknown> {
  if (factoryId == null) return undefined;
  const r = asRepo(repo);
  const row = await r.findOne({ where: { factoryId, key } });
  return row?.value;
}

/** Saves one factory's setting (insert or replace). */
export async function writeFactorySetting(
  repo: SettingsRepo | EntityManager,
  factoryId: number,
  key: string,
  value: unknown,
  updatedBy: string | null,
): Promise<void> {
  const r = asRepo(repo);
  await r.save({ factoryId, key, value, updatedBy, updatedAt: new Date() });
}
