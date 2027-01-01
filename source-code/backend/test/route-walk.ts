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

type Ctor = { prototype: object; name: string };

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
      .flatMap((ctor) => routesOf(ctor, file));
  });
}

/** The routes of one controller class (none if it isn't a controller). */
export function routesOf(ctor: Ctor, file: string): RouteInfo[] {
  if (Reflect.getMetadata(PATH_METADATA, ctor) === undefined) return [];
  const base = String(Reflect.getMetadata(PATH_METADATA, ctor));
  const proto = ctor.prototype as Record<string, unknown>;
  return Object.getOwnPropertyNames(proto)
    .filter((name) => name !== 'constructor')
    .map((name) => ({ name, handler: proto[name] as object }))
    .filter(
      ({ handler }) =>
        Reflect.getMetadata(PATH_METADATA, handler) !== undefined,
    )
    .map(({ name, handler }) => {
      const sub = String(Reflect.getMetadata(PATH_METADATA, handler));
      const path = `/${[base, sub].filter((p) => p && p !== '/').join('/')}`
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
          ...((Reflect.getMetadata(GUARDS_METADATA, ctor) as unknown[]) ?? []),
          ...((Reflect.getMetadata(GUARDS_METADATA, handler) as
            | unknown[]
            | undefined) ?? []),
        ],
      };
    });
}
