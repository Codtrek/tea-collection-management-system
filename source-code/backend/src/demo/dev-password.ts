import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The seeds' shared test password (`DEV_PASSWORD` in seed.ts), read from the file so seed.ts
 * isn't imported (importing it would run it). Local databases only; never printed.
 */
export function readDevPassword(): string {
  const src = readFileSync(join(__dirname, '..', 'seed.ts'), 'utf8');
  const password = /^const DEV_PASSWORD = '(.*)';$/m.exec(src)?.[1];
  if (!password) throw new Error('DEV_PASSWORD not found in seed.ts.');
  return password;
}
