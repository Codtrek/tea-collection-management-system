import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import {
  PLATFORM_SETTING_KEYS,
  isPlatformSettingKey,
} from './factory-settings';

/**
 * F8a: each factory's settings live in `factory_settings`. M3 (F8b) deleted the old factory keys
 * from `system_settings`; only the platform keys (`security` and the retired ones) are read
 * there, and only the platform script writes `security`.
 */
const SRC = join(__dirname, '..');

/** The files allowed to touch `system_settings`, each for the platform keys only. */
const ALLOWED = new Set([
  'admin/system-setting.entity.ts',
  // reads `security` (+ the retired keys, hidden); every other key comes from factory_settings
  'admin/admin.service.ts',
  'auth/security-settings.ts',
  'dispatch/agent-provisioning.service.ts',
  // writes only the platform keys there (isPlatformSettingKey); factory keys go to factory_settings
  'seed.ts',
  // F8b: the platform team's `settings` / `set-setting security` (by hand on the server only)
  'platform/platform-jobs.ts',
]);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return name === 'migrations' || name === 'testing'
        ? []
        : sourceFiles(path);
    }
    return name.endsWith('.ts') && !name.endsWith('.spec.ts') ? [path] : [];
  });
}

/** The code without its comments (a comment may still name the old table). */
const code = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

describe('factory settings guard (F8a)', () => {
  const files = sourceFiles(SRC).map((path) => ({
    name: relative(SRC, path).split('\\').join('/'),
    text: code(readFileSync(path, 'utf8')),
  }));

  it('only the allowed files use system_settings (modules aside)', () => {
    const users = files
      .filter(
        (f) =>
          !f.name.endsWith('.module.ts') &&
          /SystemSettingEntity|system_settings/.test(f.text),
      )
      .map((f) => f.name)
      .filter((name) => !ALLOWED.has(name));
    expect(users).toEqual([]);
  });

  it('the allowed files name no factory key when they read system_settings', () => {
    const keyReads = files
      // seed.ts lists every seeded key in one constant and branches on isPlatformSettingKey
      .filter((f) => ALLOWED.has(f.name) && f.name !== 'seed.ts')
      .flatMap((f) =>
        [...f.text.matchAll(/key:\s*'([A-Za-z]+)'/g)].map((m) => ({
          file: f.name,
          key: m[1],
        })),
      )
      // admin.service writes factory keys through writeFactorySetting, never with `key:`
      .filter((r) => !isPlatformSettingKey(r.key));
    expect(keyReads).toEqual([]);
  });

  it('the platform keys are exactly the ones M2 left in system_settings', () => {
    expect([...PLATFORM_SETTING_KEYS].sort()).toEqual(
      [
        'defaultChannel',
        'notifications',
        'passwordPolicy',
        'security',
        'sessionTimeout',
      ].sort(),
    );
  });
});
