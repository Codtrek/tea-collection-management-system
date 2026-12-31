import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import {
  cellLock,
  MODULE_KEYS,
  PORTAL_ROLES,
  SEPARATED_ADMIN_LEVELS,
} from '../admin/admin-map';
import { DEFAULT_PERMISSIONS, defaultMatrix } from './default-permissions';

/**
 * The ONE default permission list (#190): what a new factory gets (`provisionFactory`), what
 * `seed.ts` writes and what Restore defaults puts back. The portal keeps no copy.
 */
describe('DEFAULT_PERMISSIONS (the one default list)', () => {
  it('has a level for every key, for every role', () => {
    for (const role of PORTAL_ROLES) {
      expect(
        MODULE_KEYS.filter((k) => !(k in DEFAULT_PERMISSIONS[role])),
      ).toEqual([]);
    }
  });

  it('every level is one the matrix knows', () => {
    const levels = Object.values(DEFAULT_PERMISSIONS).flatMap((m) =>
      Object.values(m),
    );
    expect(
      levels.filter((l) => !['none', 'view', 'edit', 'approve'].includes(l)),
    ).toEqual([]);
  });

  it('keeps the locks: the Administrator is Approve on every pinned key and None/View on the separated ones', () => {
    for (const key of MODULE_KEYS) {
      const level = DEFAULT_PERMISSIONS.Administrator[key];
      const lock = cellLock('Administrator', key);
      if (lock === 'pinned') expect([key, level]).toEqual([key, 'approve']);
      if (lock === 'capped') {
        expect(SEPARATED_ADMIN_LEVELS as string[]).toContain(level);
      }
    }
  });

  it('can never lock the Administrator out of Administration', () => {
    expect(DEFAULT_PERMISSIONS.Administrator.administration).toBe('approve');
  });

  it('defaultMatrix() is the list, every role × every key', () => {
    const m = defaultMatrix();
    for (const role of PORTAL_ROLES) {
      for (const key of MODULE_KEYS) {
        expect(m[role][key]).toBe(DEFAULT_PERMISSIONS[role][key]);
      }
    }
  });

  it('is the only default list in the code (no copy in the portal, seed.ts or elsewhere)', () => {
    // a default matrix gives the Administrator `dashboard: 'approve'`; only this file may say so
    const root = join(__dirname, '../../..'); // source-code/
    const files = ['backend/src', 'backend/test', 'admin/src'].flatMap((d) => {
      const dir = join(root, d);
      return (readdirSync(dir, { recursive: true }) as string[])
        .filter((f) => /\.tsx?$/.test(f) && !/\.(spec|test)\.tsx?$/.test(f))
        .filter((f) => !f.includes('migrations'))
        .map((f) => join(dir, f));
    });
    const copies = files
      .filter((f) =>
        /dashboard:\s*['"]approve['"]/.test(readFileSync(f, 'utf8')),
      )
      .map((f) => relative(root, f));
    expect(copies).toEqual(['backend/src/auth/default-permissions.ts']);
  });
});
