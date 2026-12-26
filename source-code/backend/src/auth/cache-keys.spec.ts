import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { FACTORY_CACHE_PREFIX } from '../common/factory-scope.helpers';

/**
 * Multi-factory separation: a value that differs per factory (settings, prices, permissions,
 * dashboard figures) must carry its factory in the Redis key (`factoryCacheKey()` → `f:<id>:…`),
 * or one factory would be served another's cached value. Every other key is per user, per IP,
 * per agent or platform-wide, and is listed here on purpose.
 */
const ALLOWED_PREFIXES = [
  'identity:', // throttling, per user / IP (identity-throttler.guard.ts)
  'auth:password-reset:', // password-reset codes, per account fingerprint
  'harboost:admin-auth:', // platform admin password-rotation lock
  'agent:pos:', // last position per agent; agent ids are system-wide
  FACTORY_CACHE_PREFIX, // anything per factory
];

/** Files that use Redis. A new one fails this test until its keys are checked and it's added. */
const REDIS_FILES = [
  'admin-auth/admin-password-rotation.tasks.ts',
  'app.module.ts',
  'auth/password-reset.service.ts',
  'dispatch/position-cache.service.ts',
  'redis/redis.module.ts',
  'redis/redis.service.ts',
].sort();

/** Key-shaped literals that are not Redis keys. */
const NOT_KEYS = [
  'node:', // imports
  'password-reset:v1:', // HMAC input for the code digest (password-reset.service.ts digest())
];

const SRC = join(__dirname, '..');
const USES_REDIS =
  /RedisService|redisClient|ThrottlerStorageRedis|from 'ioredis'|from "ioredis"/;
/** A quoted or template literal shaped like a Redis key: `word:…` with no spaces. */
const KEY_LITERAL = /[`'"]([a-z][a-z0-9-]*:[^`'"\s]*)[`'"]/g;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return sourceFiles(p);
    return p.endsWith('.ts') && !p.endsWith('.spec.ts') ? [p] : [];
  });
}

describe('Redis keys (multi-factory)', () => {
  const files = sourceFiles(SRC)
    .filter((f) => USES_REDIS.test(readFileSync(f, 'utf8')))
    .map((f) => relative(SRC, f).split('\\').join('/'))
    .sort();

  it('every file that uses Redis is on the checked list', () => {
    expect(files).toEqual(REDIS_FILES);
  });

  it('every key literal in those files starts with an allowed prefix', () => {
    const bad: string[] = [];
    for (const f of files) {
      const src = readFileSync(join(SRC, f), 'utf8');
      for (const m of src.matchAll(KEY_LITERAL)) {
        const key = m[1];
        if (NOT_KEYS.some((p) => key.startsWith(p))) continue;
        if (!ALLOWED_PREFIXES.some((p) => key.startsWith(p))) {
          bad.push(`${f}: ${key}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });
});
