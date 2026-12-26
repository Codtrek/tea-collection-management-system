import { RequestMethod } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { readdirSync } from 'fs';
import { join } from 'path';
import { SCOPE_META, type ScopeDeclaration } from '../src/auth/factory-scope';

/** Every HTTP route of the backend, from the controllers' metadata (no app needed). */
export interface RouteInfo {
  /** `estates/estates.controller.ts EstatesController.findOne` */
  where: string;
  /** `GET /estates/:id` */
  route: string;
  method: string;
  /** `/estates/:id` */
  path: string;
  decl: ScopeDeclaration | undefined;
  guards: unknown[];
}

type Ctor = { prototype: Record<string, unknown>; name: string };

export function loadRoutes(): RouteInfo[] {
  const root = join(__dirname, '..', 'src');
  const files = (readdirSync(root, { recursive: true }) as string[]).filter(
    (f) => f.endsWith('.controller.ts'),
  );
  return files.flatMap((file) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require(join(root, file)) as Record<string, unknown>;
    return Object.values(mod)
      .filter((v): v is Ctor => typeof v === 'function')
      .filter((ctor) => Reflect.getMetadata(PATH_METADATA, ctor) !== undefined)
      .flatMap((ctor) => {
        const base = String(Reflect.getMetadata(PATH_METADATA, ctor));
        return Object.getOwnPropertyNames(ctor.prototype)
          .filter((name) => name !== 'constructor')
          .map((name) => ({ name, handler: ctor.prototype[name] as object }))
          .filter(
            ({ handler }) =>
              Reflect.getMetadata(PATH_METADATA, handler) !== undefined,
          )
          .map(({ name, handler }) => {
            const sub = String(Reflect.getMetadata(PATH_METADATA, handler));
            const path =
              `/${[base, sub].filter((p) => p && p !== '/').join('/')}`
                .replace(/\/+/g, '/')
                .replace(/(.)\/$/, '$1');
            const method =
              RequestMethod[
                Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod
              ];
            return {
              where: `${file} ${ctor.name}.${name}`,
              route: `${method} ${path}`,
              method,
              path,
              decl:
                (Reflect.getMetadata(SCOPE_META, handler) as
                  | ScopeDeclaration
                  | undefined) ??
                (Reflect.getMetadata(SCOPE_META, ctor) as
                  | ScopeDeclaration
                  | undefined),
              guards: [
                ...((Reflect.getMetadata(GUARDS_METADATA, ctor) as unknown[]) ??
                  []),
                ...((Reflect.getMetadata(GUARDS_METADATA, handler) as
                  | unknown[]
                  | undefined) ?? []),
              ],
            };
          });
      });
  });
}
