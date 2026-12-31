import {
  ForbiddenException,
  RequestMethod,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import type { DataSource } from 'typeorm';
import { EmployeesController } from '../employees/employees.controller';
import { EstatesController } from '../estates/estates.controller';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { readdirSync } from 'fs';
import { join, relative } from 'path';
import { JwtAuthGuard } from './jwt-auth.guard';
import {
  PERMISSION_META,
  SERVICE_CHECKED_META,
  type PermissionRequirement,
} from './permissions';

/**
 * Every portal route (anything behind JwtAuthGuard) that READS data must say who may read it:
 * `@RequirePermission(...)` or `@PortalOnly()`. A new GET without one fails here, so an
 * unprotected read can't ship by accident (Users-Roles-Addendum §4a).
 */
type Ctor = { prototype: Record<string, unknown>; name: string };

function loadControllers(): Array<{ file: string; ctor: Ctor }> {
  const root = join(__dirname, '..');
  const files = (readdirSync(root, { recursive: true }) as string[]).filter(
    (f) => f.endsWith('.controller.ts'),
  );
  return files.flatMap((file) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require(join(root, file)) as Record<string, unknown>;
    return Object.values(mod)
      .filter((v): v is Ctor => typeof v === 'function')
      .map((ctor) => ({ file, ctor }));
  });
}

const usesPortalGuard = (target: object): boolean =>
  ((Reflect.getMetadata(GUARDS_METADATA, target) as unknown[]) ?? []).includes(
    JwtAuthGuard,
  );

describe('portal read permissions — coverage', () => {
  const routes = loadControllers().flatMap(({ file, ctor }) => {
    const classGuarded = usesPortalGuard(ctor);
    return Object.getOwnPropertyNames(ctor.prototype)
      .filter((name) => name !== 'constructor')
      .map((name) => {
        const handler = ctor.prototype[name] as object;
        return {
          where: `${relative('.', file)} ${ctor.name}.${name}`,
          handler,
          isRoute: Reflect.getMetadata(PATH_METADATA, handler) !== undefined,
          method: Reflect.getMetadata(METHOD_METADATA, handler) as
            | RequestMethod
            | undefined,
          portal: classGuarded || usesPortalGuard(handler),
          labelled:
            Reflect.getMetadata(PERMISSION_META, handler) !== undefined ||
            Reflect.getMetadata(PERMISSION_META, ctor) !== undefined,
          serviceChecked:
            typeof Reflect.getMetadata(SERVICE_CHECKED_META, handler) ===
            'string',
        };
      })
      .filter((r) => r.isRoute && r.portal);
  });

  it('finds the portal routes (sanity)', () => {
    expect(
      routes.filter((r) => r.method === RequestMethod.GET).length,
    ).toBeGreaterThan(80);
  });

  it('every portal write has a matrix permission, @PortalOnly, or a documented @ServiceChecked', () => {
    const writes = routes.filter(
      (r) => r.method !== undefined && r.method !== RequestMethod.GET,
    );
    expect(writes.length).toBeGreaterThan(90);
    const missing = writes
      .filter((r) => !r.labelled && !r.serviceChecked)
      .map((r) => r.where);
    expect(missing).toEqual([]);
  });

  it('every portal GET route has @RequirePermission or @PortalOnly', () => {
    const missing = routes
      .filter((r) => r.method === RequestMethod.GET && !r.labelled)
      .map((r) => r.where);
    expect(missing).toEqual([]);
  });
});

/*
 * The advance-limit reads (System Settings Part 2 PR 2) answer "may I submit this?", so they need
 * the same permission as the write they come before — a view-only user gets 403, not the limit.
 */
describe('advance-limit reads need the same permission as the write', () => {
  type Ctl = { prototype: object; name: string };
  const meta = (ctor: Ctl, handler: string): PermissionRequirement => {
    const fn = Object.getOwnPropertyDescriptor(ctor.prototype, handler)
      ?.value as object;
    return Reflect.getMetadata(PERMISSION_META, fn) as PermissionRequirement;
  };
  const pairs: Array<[Ctl, string, string]> = [
    [EmployeesController, 'advanceLimit', 'requestAdvance'],
    [EstatesController, 'advanceLimit', 'issueAdvance'],
  ];

  it.each(pairs)('%p.%s needs what %s needs', (ctor, read, write) => {
    expect(meta(ctor, read)).toEqual(meta(ctor, write));
    expect(meta(ctor, read).level).toBe('edit');
  });

  // the default matrix for these two keys (Manager: view only)
  const matrix = [
    { role: 'Manager', module: 'advances', level: 'view' },
    { role: 'Manager', module: 'estateAdvances', level: 'view' },
    { role: 'Officer', module: 'advances', level: 'approve' },
    { role: 'Officer', module: 'estateAdvances', level: 'edit' },
  ];
  const find = ({
    where,
  }: {
    where: { role: string; module: { _value: string[] } };
  }) =>
    Promise.resolve(
      matrix.filter(
        (r) => r.role === where.role && where.module._value.includes(r.module),
      ),
    );
  const guard = new JwtAuthGuard(new Reflector(), {
    getRepository: () => ({ find }),
  } as unknown as DataSource);
  const ctx = (ctor: Ctl, handler: string, role: string) =>
    ({
      getHandler: () =>
        Object.getOwnPropertyDescriptor(ctor.prototype, handler)
          ?.value as object,
      getClass: () => ctor,
      switchToHttp: () => ({
        getRequest: () => ({ user: { sub: '1', role, factoryId: 1 } }),
      }),
    }) as unknown as ExecutionContext;

  beforeAll(() => {
    // authentication itself (passport) is tested elsewhere; here it always succeeds
    jest
      .spyOn(
        Object.getPrototypeOf(JwtAuthGuard.prototype) as InstanceType<
          ReturnType<typeof AuthGuard>
        >,
        'canActivate',
      )
      .mockResolvedValue(true);
  });

  it.each(pairs)(
    '%p.%s: a view-only user (Manager) gets 403; an Officer gets through',
    async (ctor, read) => {
      await expect(
        guard.canActivate(ctx(ctor, read, 'Manager')),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(guard.canActivate(ctx(ctor, read, 'Officer'))).resolves.toBe(
        true,
      );
    },
  );
});
