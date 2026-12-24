import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * Multi-factory separation: the caller's factory always comes from the server (`factoryOf()`,
 * re-read from the database on every request), never from the request. The global
 * ValidationPipe drops body fields a DTO doesn't declare, so a DTO, query, param, header or path
 * that names a factory is the only way one could get in. This test fails if one appears.
 *
 * Allowed: the two owner-app DTOs where the factory is the *target* the owner picks (the
 * factory to ask for collection, or to join); their services check it against the owner's own
 * estate links.
 */
const ALLOWED_DTO_FILES = [
  'collections/collection-requests/dto/create-collection-request.dto.ts',
  'estates/dto/membership.dto.ts',
];

const SRC = join(__dirname, '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return sourceFiles(p);
    return p.endsWith('.ts') && !p.endsWith('.spec.ts') ? [p] : [];
  });
}

const rel = (f: string) => relative(SRC, f).split('\\').join('/');
const files = sourceFiles(SRC);

/** A class property named like a factory: `factoryId: number`, `factory_id?: number`, … */
const FACTORY_PROPERTY =
  /^\s*(?:@\w+\([^)]*\)\s*)*(?:readonly\s+)?(factory|factoryId|factory_id|factoryIds|factory_ids)\s*[!?]?\s*:/m;

describe('the factory never comes from the request', () => {
  it('no DTO declares a factory field, except the two owner-app targets', () => {
    const found = files
      .filter((f) => /\/dto\/|\.dto\.ts$/.test(rel(f)))
      .filter((f) => FACTORY_PROPERTY.test(readFileSync(f, 'utf8')))
      .map(rel)
      .sort();
    expect(found).toEqual([...ALLOWED_DTO_FILES].sort());
  });

  describe('controllers', () => {
    const controllers = files.filter((f) => f.endsWith('.controller.ts'));

    it('no @Query, @Param or @Headers reads a factory', () => {
      const bad = controllers.flatMap((f) =>
        [
          ...readFileSync(f, 'utf8').matchAll(
            /@(Query|Param|Headers)\(\s*['"`][^'"`]*factor[^'"`]*['"`]/gi,
          ),
        ].map((m) => `${rel(f)}: ${m[0]}`),
      );
      expect(bad).toEqual([]);
    });

    it('no route path has a :factory parameter', () => {
      const bad = controllers.flatMap((f) =>
        [
          ...readFileSync(f, 'utf8').matchAll(
            /@(Controller|Get|Post|Put|Patch|Delete|All)\(\s*['"`][^'"`]*:factor[^'"`]*['"`]/gi,
          ),
        ].map((m) => `${rel(f)}: ${m[0]}`),
      );
      expect(bad).toEqual([]);
    });

    it('no handler reads a factory from the raw body, query, params or headers', () => {
      const bad = controllers.flatMap((f) =>
        [
          ...readFileSync(f, 'utf8').matchAll(
            /\b(body|query|params|headers)\s*(\.|\[\s*['"`])\s*(x-)?factor/gi,
          ),
        ].map((m) => `${rel(f)}: ${m[0]}`),
      );
      expect(bad).toEqual([]);
    });
  });
});
