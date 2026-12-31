import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { DEFAULT_PERMISSIONS } from './default-permissions';

/**
 * The backend's starting matrix (what a new factory gets) must be the portal's fallback matrix,
 * cell for cell. The portal file is read as text: its object literal is plain JSON-like data.
 */
const PORTAL = join(__dirname, '../../../admin/src/context/permissions.ts');

function portalMatrix(): Record<string, Record<string, string>> {
  const src = readFileSync(PORTAL, 'utf8');
  const head = 'export const DEFAULT_PERMISSIONS: PermissionMatrix = ';
  const start = src.indexOf(head);
  if (start < 0) throw new Error('DEFAULT_PERMISSIONS not found in the portal');
  const body = src.slice(start + head.length);
  let depth = 0;
  let end = -1;
  for (let i = 0; i < body.length && end < 0; i++) {
    if (body[i] === '{') depth++;
    if (body[i] === '}' && --depth === 0) end = i;
  }
  // the literal holds only names, quoted levels and comments
  const literal: unknown = runInNewContext(`(${body.slice(0, end + 1)})`);
  return literal as Record<string, Record<string, string>>;
}

describe('DEFAULT_PERMISSIONS (F8a)', () => {
  it('is the portal’s fallback matrix, cell for cell', () => {
    expect(DEFAULT_PERMISSIONS).toEqual(portalMatrix());
  });

  it('every level is one the matrix knows', () => {
    const levels = Object.values(DEFAULT_PERMISSIONS).flatMap((m) =>
      Object.values(m),
    );
    expect(
      levels.filter((l) => !['none', 'view', 'edit', 'approve'].includes(l)),
    ).toEqual([]);
  });
});
